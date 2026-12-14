import { createGoogle } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { ModelConnection } from './connection-config.js';

export function createChatLanguageModel(
  config: ModelConnection,
  transport: typeof fetch,
) {
  if (config.protocol === 'google')
    return createGoogle({
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      fetch: transport,
    })(config.model);
  return createOpenAICompatible({
    name: 'openai',
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    fetch: transport,
    supportsStructuredOutputs: true,
    includeUsage: true,
  }).chatModel(config.model);
}
