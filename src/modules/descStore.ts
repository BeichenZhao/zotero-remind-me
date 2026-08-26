/**
 * Storage for the per-item notes shown in the hover card.
 *
 * Three sections (brief / novelty / limitation), each with a user-written
 * text and an AI draft. Everything lives in the item's Extra field, one
 * physical line per value (`RemindMe: ...`, `RemindMe-Novelty-AI: ...`, ...),
 * following the `Key: value` per-line convention Zotero and other plugins
 * use, so it syncs with the library and never touches lines owned by anyone
 * else. Newlines inside a value are stored as the literal two characters
 * `\n` and restored on read.
 */

export type Section = "brief" | "novelty" | "limitation";
export type DescriptionKind = "user" | "ai";

export const SECTIONS: Section[] = ["brief", "novelty", "limitation"];

/** List sections hold one entry per line; brief is free text. */
export function isListSection(section: Section) {
  return section !== "brief";
}

function keyFor(section: Section, kind: DescriptionKind) {
  const base =
    section === "brief"
      ? "RemindMe"
      : `RemindMe-${section[0].toUpperCase()}${section.slice(1)}`;
  return kind === "ai" ? `${base}-AI` : base;
}

function lineRegExp(section: Section, kind: DescriptionKind) {
  return new RegExp(`^${keyFor(section, kind)}:\\s*(.*)$`, "i");
}

function encode(text: string) {
  return text.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").trim();
}

function decode(text: string) {
  return text.replace(/\\(n|\\)/g, (_, c) => (c === "n" ? "\n" : "\\"));
}

export function getDescription(
  item: Zotero.Item,
  section: Section,
  kind: DescriptionKind,
): string | null {
  const re = lineRegExp(section, kind);
  const extra = String(item.getField("extra") || "");
  for (const line of extra.split(/\r?\n/)) {
    const match = line.match(re);
    if (match) {
      const text = decode(match[1].trim());
      return text || null;
    }
  }
  return null;
}

export function getDescriptions(item: Zotero.Item, section: Section) {
  return {
    user: getDescription(item, section, "user"),
    ai: getDescription(item, section, "ai"),
  };
}

/**
 * Write (or remove, when text is empty) one of our lines. Always re-reads
 * Extra from the item right before writing so nothing another writer just
 * added is lost.
 */
export async function setDescription(
  item: Zotero.Item,
  section: Section,
  kind: DescriptionKind,
  text: string,
) {
  const re = lineRegExp(section, kind);
  const value = encode(text);
  const current = String(item.getField("extra") || "");
  const lines = current.split(/\r?\n/).filter((line) => !re.test(line));
  // Drop trailing blank lines left behind by a removed line
  while (lines.length && !lines[lines.length - 1].trim()) {
    lines.pop();
  }
  if (value) {
    lines.push(`${keyFor(section, kind)}: ${value}`);
  }
  const next = lines.join("\n");
  if (next === current) {
    return;
  }
  item.setField("extra", next);
  await item.saveTx();
}
