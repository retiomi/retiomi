import { classifyProviderFailure } from './classify.js';
import { ProviderError, type FetchLike } from './types.js';

// Performs the provider call and returns the parsed JSON body. A non-2xx answer becomes a
// ProviderError carrying only the status; the provider's body text is never surfaced.
export async function readJson(provider: string, fetchImpl: FetchLike, url: string, init: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') throw new ProviderError(`${provider}: request timed out`);
    if (err instanceof Error && err.name === 'AbortError') throw new ProviderError(`${provider}: request aborted`);
    throw new ProviderError(`${provider}: network error`);
  }
  if (!res.ok) {
    // Anthropic, OpenAI and Gemini all put a human-readable reason at error.message (field paths such as
    // "tools.0.name: ..."). It is operational detail, not household content; keep 300 characters of it.
    let detail: string | undefined;
    let body: unknown;
    try {
      body = await res.json();
      const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
      if (typeof message === 'string') detail = message.slice(0, 300);
    } catch {
      detail = undefined;
    }
    throw new ProviderError(`${provider}: provider returned status ${res.status}`, res.status, detail, classifyProviderFailure(res.status, body));
  }
  try {
    return await res.json();
  } catch {
    throw new ProviderError(`${provider}: response body is not JSON`, res.status);
  }
}
