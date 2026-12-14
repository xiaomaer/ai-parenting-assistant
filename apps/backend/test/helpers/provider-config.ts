export const chatEnv = {
  MODEL_MODE: 'remote',
  CHAT_PROTOCOL: 'openai',
  CHAT_BASE_URL: 'https://chat.example.invalid/v1/',
  CHAT_API_KEY: 'synthetic-chat-key',
  CHAT_MODEL_ID: 'example/chat-model',
  MODEL_PROJECT_ALIAS: 'chat-project',
  MODEL_RPM: '20',
  MODEL_TPM: '1000000',
  MODEL_RPD: '1000',
};

export const knowledgeEnv = {
  ...chatEnv,
  KNOWLEDGE_ENABLED: 'true',
  EMBEDDING_PROTOCOL: 'openai',
  EMBEDDING_BASE_URL: 'https://vectors.example.invalid/v1/',
  EMBEDDING_API_KEY: 'synthetic-embedding-key',
  EMBEDDING_MODEL_ID: 'example/vector-model',
  EMBEDDING_DIMENSIONS: '3',
  EMBEDDING_PROJECT_ALIAS: 'vector-project',
  EMBEDDING_RPM: '20',
  EMBEDDING_TPM: '1000000',
  EMBEDDING_RPD: '1000',
  KNOWLEDGE_MINIMUM_SIMILARITY: '0.5',
};
