/**
 * LLM provider presets. Anthropic uses its native Messages API; everything
 * else speaks the OpenAI-compatible chat/completions format, so any
 * OpenAI-compatible endpoint (local Ollama, LM Studio, relay services, ...)
 * works through the "custom" preset.
 *
 * `baseUrl` conventions:
 *   - anthropic: origin only, `/v1/messages` is appended
 *   - openai-compatible: includes `/v1`, `/chat/completions` is appended
 */

export type ProviderId =
  | "anthropic"
  | "openai"
  | "deepseek"
  | "moonshot"
  | "qwen"
  | "ollama"
  | "custom";

export type ApiFormat = "anthropic" | "openai";

export interface ProviderPreset {
  id: ProviderId;
  label: string;
  format: ApiFormat;
  baseUrl: string;
  model: string;
  needsKey: boolean;
}

export const PROVIDERS: ProviderPreset[] = [
  {
    id: "anthropic",
    label: "Claude (Anthropic)",
    format: "anthropic",
    baseUrl: "https://api.anthropic.com",
    model: "claude-opus-5",
    needsKey: true,
  },
  {
    // GPT-5.6 family (2026): sol = frontier, terra = balanced, luna = cheap.
    id: "openai",
    label: "OpenAI",
    format: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-5.6-terra",
    needsKey: true,
  },
  {
    // deepseek-chat / deepseek-reasoner were retired 2026-07-24.
    id: "deepseek",
    label: "DeepSeek",
    format: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-v4-pro",
    needsKey: true,
  },
  {
    // kimi-k2-* retired 2026-05-25; api.moonshot.ai is the documented host.
    id: "moonshot",
    label: "Kimi (Moonshot)",
    format: "openai",
    baseUrl: "https://api.moonshot.ai/v1",
    model: "kimi-k3",
    needsKey: true,
  },
  {
    // Alibaba deprecated the shared dashscope.aliyuncs.com host in favour of
    // per-workspace domains; the user must fill in their WorkspaceId.
    // "qwen-plus" is the alias that tracks the latest stable Plus model.
    id: "qwen",
    label: "Qwen (Alibaba Model Studio)",
    format: "openai",
    baseUrl:
      "https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    needsKey: true,
  },
  {
    id: "ollama",
    label: "Ollama (local)",
    format: "openai",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen3",
    needsKey: false,
  },
  {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    format: "openai",
    baseUrl: "",
    model: "",
    needsKey: false,
  },
];

export function getProvider(id: string): ProviderPreset {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[PROVIDERS.length - 1];
}
