import { getPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import { getProvider } from "./providers";
import { SECTIONS, Section, isListSection } from "./descStore";

/**
 * Generate a one-sentence description for the item via the configured LLM.
 *
 * Runs inside Zotero's privileged (Firefox chrome) context, so requests go
 * through `Zotero.HTTP.request` rather than a bundled SDK. Anthropic uses the
 * Messages API; every other provider uses the OpenAI chat/completions format.
 */

const TIMEOUT_MS = 90_000;
const MAX_ABSTRACT_CHARS = 6000;

export class AIConfigError extends Error {}

/** Language names as they are spelled out to the model in the prompt. */
const LANGUAGE_NAMES: Record<string, string> = {
  "zh-CN": "Simplified Chinese (简体中文)",
  "zh-TW": "Traditional Chinese (繁體中文)",
  en: "English",
  ja: "Japanese (日本語)",
  ko: "Korean (한국어)",
  de: "German (Deutsch)",
  fr: "French (Français)",
  es: "Spanish (Español)",
  pt: "Portuguese (Português)",
  ru: "Russian (Русский)",
};

export async function generateDescription(
  item: Zotero.Item,
  section: Section,
  fulltext?: string | null,
): Promise<string> {
  const settings = readSettings();
  const { system, user: metadata } = buildPrompt(item, section);
  if (fulltext === undefined && getPref("readPdf")) {
    fulltext = await getAttachmentText(item);
  }
  const user = fulltext
    ? `${metadata}\n\nFull text of the paper:\n${fulltext}`
    : metadata;
  const text =
    settings.format === "anthropic"
      ? await callAnthropic(settings, system, user)
      : await callOpenAI(settings, system, user);
  return isListSection(section) ? cleanupList(text) : cleanup(text);
}

/**
 * Generate every section at once. The full text is read a single time and
 * the three requests run in parallel; each result is returned as either the
 * text or the error so the caller can report per section.
 */
export async function generateAll(
  item: Zotero.Item,
): Promise<Record<Section, { text?: string; error?: Error }>> {
  readSettings(); // fail fast on missing configuration
  const fulltext = getPref("readPdf") ? await getAttachmentText(item) : null;
  const results = await Promise.allSettled(
    SECTIONS.map((section) => generateDescription(item, section, fulltext)),
  );
  const out = {} as Record<Section, { text?: string; error?: Error }>;
  SECTIONS.forEach((section, i) => {
    const r = results[i];
    out[section] =
      r.status === "fulfilled"
        ? { text: r.value }
        : {
            error:
              r.reason instanceof Error
                ? r.reason
                : new Error(String(r.reason)),
          };
  });
  return out;
}

/**
 * Plain text of the item's best attachment (PDF or snapshot), untruncated.
 * Uses Zotero's full-text cache when the attachment is indexed and falls
 * back to extracting the PDF on the spot. Returns null when there is nothing
 * usable so the caller can proceed with metadata only.
 */
async function getAttachmentText(item: Zotero.Item): Promise<string | null> {
  try {
    const attachment: any = await item.getBestAttachment();
    if (!attachment) {
      return null;
    }
    // Zotero.Item#attachmentText: async getter backed by the full-text cache
    let text: string = String((await attachment.attachmentText) || "").trim();
    if (!text && attachment.attachmentContentType === "application/pdf") {
      const worker: any = (Zotero as any).PDFWorker;
      const result = await worker?.getFullText?.(attachment.id, null, false);
      text = String(result?.text || "").trim();
    }
    return text || null;
  } catch (e) {
    ztoolkit.log("RemindMe: could not read attachment text", e);
    return null;
  }
}

/**
 * Rewrite the user's own notes for a section: tighten wording and structure
 * without adding or dropping facts. Keeps the language of the input.
 */
export async function rephraseDescription(
  item: Zotero.Item,
  section: Section,
  text: string,
): Promise<string> {
  const settings = readSettings();
  const extra = String(getPref("prompt") || "").trim();
  const shape =
    section === "brief"
      ? "Rewrite the notes as exactly ONE clear, concrete sentence."
      : "Rewrite the notes as 2 to 5 concise items, one per line, one specific point each. Merge duplicates and split entangled points. Output plain lines only: no numbering, no bullet symbols, no headings, no markdown.";
  const system = [
    "You are an editor polishing a researcher's private notes about a paper.",
    shape,
    "Preserve the meaning of the notes: do not add claims that are not in the notes, and do not drop points. Use the paper metadata below only to resolve ambiguity.",
    "Write in the same language as the notes. No preamble, no quotes — output only the rewritten notes.",
    extra ? `Additional instructions from the user: ${extra}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const user = `${buildPrompt(item, section).user}\n\nNotes to rewrite:\n${text}`;
  const out =
    settings.format === "anthropic"
      ? await callAnthropic(settings, system, user)
      : await callOpenAI(settings, system, user);
  return isListSection(section) ? cleanupList(out) : cleanup(out);
}

/** Cheap round-trip used by the "Test connection" button in preferences. */
export async function testConnection(): Promise<string> {
  const settings = readSettings();
  const system = "Reply with the single word OK.";
  const user = "ping";
  const text =
    settings.format === "anthropic"
      ? await callAnthropic(settings, system, user)
      : await callOpenAI(settings, system, user);
  return cleanup(text);
}

interface Settings {
  format: "anthropic" | "openai";
  baseUrl: string;
  apiKey: string;
  model: string;
  language: string;
  extraPrompt: string;
}

function readSettings(): Settings {
  const provider = getProvider(String(getPref("provider") || "anthropic"));
  const baseUrl = String(getPref("baseUrl") || provider.baseUrl)
    .trim()
    .replace(/\/+$/, "");
  const apiKey = String(getPref("apiKey") || "").trim();
  const model = String(getPref("model") || provider.model).trim();
  if (!baseUrl || !model || /\{[A-Za-z]+\}/.test(baseUrl)) {
    // Empty, or still contains a preset placeholder such as {WorkspaceId}
    throw new AIConfigError(getString("ai-error-config"));
  }
  if (provider.needsKey && !apiKey) {
    throw new AIConfigError(getString("ai-error-no-key"));
  }
  return {
    format: provider.format,
    baseUrl,
    apiKey,
    model,
    language: String(getPref("language") || "zh-CN"),
    extraPrompt: String(getPref("prompt") || "").trim(),
  };
}

const SECTION_TASKS: Record<Section, (lang: string) => string> = {
  brief: (lang) =>
    [
      `Write exactly ONE sentence in ${lang} that captures the paper's core contribution or finding, so the reader can recall the paper at a glance.`,
      "Be concrete: name the method, system, or result rather than restating the topic.",
      "No preamble, no quotes, no markdown — output only the sentence.",
    ].join("\n"),
  novelty: (lang) =>
    [
      `List the paper's key novel contributions in ${lang} — what it does that prior work did not.`,
      "Give 2 to 4 items, each a single concise line (one specific point per line).",
      "Output plain lines only: no numbering, no bullet symbols, no headings, no markdown, no preamble.",
    ].join("\n"),
  limitation: (lang) =>
    [
      `List the paper's main limitations, weaknesses, or open questions in ${lang} — both those the authors acknowledge and ones evident from the abstract.`,
      "Give 2 to 4 items, each a single concise line (one specific point per line).",
      "Output plain lines only: no numbering, no bullet symbols, no headings, no markdown, no preamble.",
    ].join("\n"),
};

function buildPrompt(item: Zotero.Item, section: Section) {
  const language = String(getPref("language") || "zh-CN");
  const langName = LANGUAGE_NAMES[language] ?? language;
  const extra = String(getPref("prompt") || "").trim();

  const system = [
    "You are an assistant helping a researcher remember what papers are about.",
    SECTION_TASKS[section](langName),
    "Do not mention the authors, journal, or year.",
    extra ? `Additional instructions from the user: ${extra}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const title = String(item.getField("title") || "");
  const abstract = String(item.getField("abstractNote") || "").trim();
  const journal = String(
    item.getField("publicationTitle") ||
      item.getField("proceedingsTitle") ||
      "",
  );
  const year = String(item.getField("year") || "");
  const authors = item
    .getCreators()
    .slice(0, 3)
    .map((c) => [c.firstName, c.lastName].filter(Boolean).join(" "))
    .join(", ");

  const lines = [`Title: ${title}`];
  if (authors) lines.push(`Authors: ${authors}`);
  if (journal) lines.push(`Venue: ${journal}${year ? ` (${year})` : ""}`);
  lines.push(
    abstract
      ? `Abstract: ${abstract.slice(0, MAX_ABSTRACT_CHARS)}`
      : "Abstract: (not available — rely on the full text if provided, otherwise infer carefully from the title alone and keep it cautious)",
  );
  return { system, user: lines.join("\n") };
}

async function callAnthropic(s: Settings, system: string, user: string) {
  const body = {
    model: s.model,
    max_tokens: 1024,
    system,
    messages: [{ role: "user", content: user }],
  };
  const data = await postJSON(`${s.baseUrl}/v1/messages`, body, {
    "x-api-key": s.apiKey,
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
  });
  if (data?.stop_reason === "refusal") {
    throw new Error(
      `Refused${data?.stop_details?.explanation ? `: ${data.stop_details.explanation}` : ""}`,
    );
  }
  const text = (data?.content ?? [])
    .filter((b: any) => b?.type === "text")
    .map((b: any) => b.text)
    .join("")
    .trim();
  if (!text) {
    throw new Error("Empty response from Anthropic API");
  }
  return text;
}

async function callOpenAI(s: Settings, system: string, user: string) {
  const body = {
    model: s.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: 0.3,
  };
  const headers: Record<string, string> = {};
  if (s.apiKey) {
    headers.Authorization = `Bearer ${s.apiKey}`;
  }
  const data = await postJSON(`${s.baseUrl}/chat/completions`, body, headers);
  const text = String(data?.choices?.[0]?.message?.content ?? "").trim();
  if (!text) {
    throw new Error("Empty response from API");
  }
  return text;
}

async function postJSON(
  url: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<any> {
  try {
    const xhr = await Zotero.HTTP.request("POST", url, {
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      responseType: "json",
      timeout: TIMEOUT_MS,
    });
    return xhr.response;
  } catch (e: any) {
    // Zotero.HTTP wraps non-2xx in UnexpectedStatusException with the xhr
    const xhr = e?.xmlhttp;
    if (xhr) {
      let detail = "";
      try {
        const resp =
          typeof xhr.response === "string"
            ? JSON.parse(xhr.response)
            : xhr.response;
        detail = resp?.error?.message ?? resp?.message ?? "";
      } catch {
        // ignore
      }
      throw new Error(
        `HTTP ${xhr.status}${detail ? `: ${detail}` : ` ${xhr.statusText || ""}`}`,
      );
    }
    throw e;
  }
}

function cleanup(text: string) {
  return text
    .replace(/^["'“”「」]+|["'“”「」]+$/g, "")
    .replace(/\s*\r?\n\s*/g, " ")
    .trim();
}

/** One item per line; strip any numbering / bullets the model added anyway. */
function cleanupList(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:[-*•‣▪]|\d+[.)、]|[（(]\d+[)）])\s*/, "")
        .replace(/^["'“”「」]+|["'“”「」]+$/g, "")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
}
