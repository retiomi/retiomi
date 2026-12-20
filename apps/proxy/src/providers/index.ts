import { anthropicProvider } from './anthropic.js';
import { geminiProvider } from './gemini.js';
import { openaiProvider } from './openai.js';
import type { Provider, ProviderName } from './types.js';

export const providers: Record<ProviderName, Provider> = {
  anthropic: anthropicProvider,
  openai: openaiProvider,
  gemini: geminiProvider,
};

export * from './types.js';
export { anthropicProvider, openaiProvider, geminiProvider };
