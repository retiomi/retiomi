// Wire shapes shared with apps/proxy (its README is the contract): one completion request and response, the parts
// a message can carry, and the tool definition the model sees. Nothing here is household data.

export type Tier = 'small' | 'strong';

export type TextPart = { type: 'text'; text: string };
export type ToolUsePart = { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> };
export type ToolResultPart = { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean | undefined };
export type Part = TextPart | ToolUsePart | ToolResultPart;

export interface WireMessage {
  role: 'user' | 'assistant';
  content: Part[];
  /** Provider state (reasoning items, thought signatures) echoed back with the assistant message it came with. */
  opaque?: string | undefined;
}

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface CompletionRequest {
  tier: Tier;
  messages: WireMessage[];
  tools?: ToolDef[];
  system?: string;
  maxTokens?: number;
}

export interface CompletionResponse {
  message: WireMessage;
  stopReason: 'end' | 'tool_use' | 'max_tokens';
  usage: { inputTokens: number; outputTokens: number };
  model: string;
}

/** GET /api/config, the fields the page uses. */
export interface AssistantConfig {
  provider: string;
  assistantAvailable: boolean;
  allowances: { daily: number; monthly: number };
  providersPassing: string[];
  /** The model id of each slot, so the upload sheet can name where a PDF goes (Decision 93). Absent on an older proxy. */
  models?: { small: string; strong: string };
  /** The two models each provider would use with a household's own key. */
  providerModels?: Record<string, { small: string; strong: string }>;
}

export type ProviderName = 'anthropic' | 'openai' | 'gemini';
export const PROVIDER_NAMES: readonly ProviderName[] = ['anthropic', 'openai', 'gemini'];
export const PROVIDER_LABELS: Record<ProviderName, string> = { anthropic: 'Anthropic', openai: 'OpenAI', gemini: 'Gemini' };
