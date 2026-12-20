import type { ProviderFailure } from './classify.js';

// Provider-neutral completion shapes. The web app speaks this shape to POST /api/assistant;
// each adapter translates it to and from one provider's wire format.

export const PROVIDER_NAMES = ['anthropic', 'openai', 'gemini'] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

export type Tier = 'small' | 'strong';

export interface TextPart {
  type: 'text';
  text: string;
}

export interface ToolUsePart {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResultPart {
  type: 'tool_result';
  toolUseId: string;
  content: string;
  isError?: boolean | undefined;
}

export type ContentPart = TextPart | ToolUsePart | ToolResultPart;

export interface Message {
  role: 'user' | 'assistant';
  content: ContentPart[];
  // Provider-specific state the client must echo back untouched on the next turn
  // (OpenAI reasoning items, Gemini thought signatures). Never inspected by the web app.
  opaque?: string | undefined;
}

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface CompletionRequest {
  messages: Message[];
  tools?: ToolDef[];
  system?: string;
  maxTokens?: number;
}

// What an adapter accepts: the page's shapes above, which are its wire contract and stay as they are, plus two things
// only the proxy's own routes may ask for (Decision 93). No request body can carry either.

// A file the model reads as it is: a statement's pages. User turns only.
export interface DocumentPart {
  type: 'document';
  mediaType: 'application/pdf';
  /** base64 */
  data: string;
}

export type ProviderContentPart = ContentPart | DocumentPart;

export interface ProviderMessage {
  role: 'user' | 'assistant';
  content: ProviderContentPart[];
  opaque?: string | undefined;
}

export interface ProviderRequest extends Omit<CompletionRequest, 'messages'> {
  messages: ProviderMessage[];
  /** The one tool the model must call: how a route gets an answer in a fixed schema. Forced where the provider allows
   * it; the Anthropic adapter asks instead (issue 29), so a route still checks that the call came back. */
  toolChoice?: string;
}

export type StopReason = 'end' | 'tool_use' | 'max_tokens';

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface CompletionResponse {
  message: Message;
  stopReason: StopReason;
  usage: Usage;
  model: string;
}

export type FetchLike = typeof fetch;

export interface CompleteOptions {
  apiKey: string;
  model: string;
  fetch: FetchLike;
  signal?: AbortSignal;
}

export interface Provider {
  readonly name: ProviderName;
  complete(req: ProviderRequest, opts: CompleteOptions): Promise<CompletionResponse>;
}

// Raised by an adapter when the provider answers with a non-2xx status or an unreadable body.
// `safeMessage` never contains provider body text; it is what the proxy may show a client.
export class ProviderError extends Error {
  readonly providerStatus: number | undefined;
  readonly safeMessage: string;
  /** The provider's own error message, capped at 300 characters: it names request fields, never our content. */
  readonly providerDetail: string | undefined;
  /** Whether a retry can fix it; only a provider's own non-2xx answer is ever anything but transient (Decision 54). */
  readonly failure: ProviderFailure;
  constructor(safeMessage: string, providerStatus?: number, providerDetail?: string, failure: ProviderFailure = { kind: 'transient' }) {
    super(safeMessage);
    this.failure = failure;
    this.name = 'ProviderError';
    this.safeMessage = safeMessage;
    this.providerStatus = providerStatus;
    this.providerDetail = providerDetail;
  }
}

export const DEFAULT_MAX_TOKENS = 8192;
