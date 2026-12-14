import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readModelConfig } from '../src/models/config.js';
import { readKnowledgeConfig } from '../src/knowledge/config.js';

import { chatEnv, knowledgeEnv } from './helpers/provider-config.js';

test('三组连接独立，模型标识不再限 Gemini，禁用组不要求凭据', () => {
  const chat = readModelConfig(chatEnv);
  assert.equal(chat.mode, 'remote');
  assert.equal(chat.baseURL, 'https://chat.example.invalid/v1');
  assert.equal(chat.apiKey, chatEnv.CHAT_API_KEY);
  assert.equal(chat.model, chatEnv.CHAT_MODEL_ID);
  const knowledge = readKnowledgeConfig(knowledgeEnv)!;
  assert.equal(knowledge.embedding.apiKey, knowledgeEnv.EMBEDDING_API_KEY);
  assert.equal(knowledge.embedding.project, 'vector-project');
  assert.equal(knowledge.embedding.dimensions, 3);
  assert.deepEqual(
    readKnowledgeConfig({
      ...knowledgeEnv,
      CHAT_PROTOCOL: 'invalid',
      CHAT_BASE_URL: 'invalid',
      KNOWLEDGE_GENERATION_APPROVALS_FILE: '/unused-runtime-approvals.json',
    }),
    knowledge,
  );
  assert.equal(knowledge.rerankEnabled, false);
  assert.equal(knowledge.rerank, undefined);
  assert.equal(
    readModelConfig({ MODEL_MODE: 'disabled', CHAT_PROTOCOL: 'invalid' }).mode,
    'disabled',
  );
  assert.equal(
    readKnowledgeConfig({
      KNOWLEDGE_ENABLED: 'false',
      EMBEDDING_PROTOCOL: 'invalid',
    }),
    null,
  );
  assert.ok(
    readKnowledgeConfig({ ...knowledgeEnv, RERANK_PROTOCOL: 'invalid' }),
  );
});

test('部分新配置不从聊天或旧变量借用，错误不包含 Key 或 URL', () => {
  for (const name of [
    'CHAT_PROTOCOL',
    'CHAT_BASE_URL',
    'CHAT_API_KEY',
    'CHAT_MODEL_ID',
    'MODEL_PROJECT_ALIAS',
  ]) {
    assert.throws(
      () =>
        readModelConfig({
          ...chatEnv,
          GOOGLE_GENERATIVE_AI_API_KEY: 'old-secret',
          GOOGLE_MODEL_ID: 'gemini-test',
          [name]: '',
        }),
      (error) =>
        error instanceof Error &&
        !/synthetic-chat-key|old-secret|example.invalid/.test(error.message),
    );
  }
  for (const name of [
    'EMBEDDING_PROTOCOL',
    'EMBEDDING_BASE_URL',
    'EMBEDDING_API_KEY',
    'EMBEDDING_MODEL_ID',
    'EMBEDDING_DIMENSIONS',
    'EMBEDDING_PROJECT_ALIAS',
  ])
    assert.throws(() =>
      readKnowledgeConfig({
        ...knowledgeEnv,
        GOOGLE_GENERATIVE_AI_API_KEY: 'old-secret',
        [name]: '',
      }),
    );
  for (const url of [
    'ftp://example.invalid',
    'https://user:secret@example.invalid/v1',
    'https://example.invalid/v1?key=secret',
    'https://example.invalid/v1#secret',
  ])
    assert.throws(
      () => readModelConfig({ ...chatEnv, CHAT_BASE_URL: url }),
      (error) => error instanceof Error && !error.message.includes('secret'),
    );
  for (const protocol of ['openai-compatible', 'siliconflow', 'other'])
    assert.throws(() =>
      readModelConfig({ ...chatEnv, CHAT_PROTOCOL: protocol }),
    );
  for (const value of ['0', '4097', '1.5', 'NaN'])
    assert.throws(() =>
      readKnowledgeConfig({ ...knowledgeEnv, EMBEDDING_DIMENSIONS: value }),
    );
});

test('重排只接受 siliconflow，启用时需要完整连接和独立分数', () => {
  const env = {
    ...knowledgeEnv,
    KNOWLEDGE_RERANK_ENABLED: 'true',
    RERANK_PROTOCOL: 'siliconflow',
    RERANK_BASE_URL: 'https://rank.example.invalid/v1/',
    RERANK_API_KEY: 'synthetic-rerank-key',
    RERANK_MODEL_ID: 'example/reranker',
    RERANK_PROJECT_ALIAS: 'rank-project',
    RERANK_RPM: '10',
    RERANK_TPM: '100000',
    RERANK_RPD: '100',
    KNOWLEDGE_MINIMUM_SCORE: '0.2',
  };
  const config = readKnowledgeConfig(env)!;
  assert.ok(config.rerankEnabled);
  assert.equal(config.rerank.baseURL, 'https://rank.example.invalid/v1');
  assert.equal(config.rerank.model, 'example/reranker');
  for (const name of [
    'RERANK_PROTOCOL',
    'RERANK_BASE_URL',
    'RERANK_API_KEY',
    'RERANK_MODEL_ID',
    'RERANK_PROJECT_ALIAS',
    'RERANK_RPM',
    'KNOWLEDGE_MINIMUM_SCORE',
  ])
    assert.throws(() => readKnowledgeConfig({ ...env, [name]: '' }));
  assert.throws(() =>
    readKnowledgeConfig({ ...env, RERANK_PROTOCOL: 'siliconflow-compatible' }),
  );
});

test('纯旧 Google 配置继续工作，remote 模式不隐式采用旧 Key', () => {
  const env = {
    MODEL_MODE: 'google',
    GOOGLE_GENERATIVE_AI_API_KEY: 'old-key',
    GOOGLE_MODEL_ID: 'gemini-example',
    MODEL_PROJECT_ALIAS: 'old-project',
    MODEL_RPM: '10',
    MODEL_TPM: '100000',
    MODEL_RPD: '100',
    KNOWLEDGE_ENABLED: 'true',
    EMBEDDING_RPM: '10',
    EMBEDDING_TPM: '100000',
    EMBEDDING_RPD: '100',
    KNOWLEDGE_MINIMUM_SIMILARITY: '0.5',
  };
  assert.equal(readModelConfig(env).apiKey, 'old-key');
  assert.equal(readKnowledgeConfig(env)?.embedding.apiKey, 'old-key');
  assert.throws(() => readModelConfig({ ...env, MODEL_MODE: 'remote' }));
  assert.throws(() => readKnowledgeConfig({ ...env, MODEL_MODE: 'remote' }));
});
