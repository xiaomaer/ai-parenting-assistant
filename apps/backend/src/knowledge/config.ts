import {
  baseURL,
  googleBaseURL,
  hasConnection,
  positive,
  projectAlias,
  readConnection,
  required,
  siliconflowBaseURL,
  type ModelConnection,
  type ModelProtocol,
} from '../models/connection-config.js';

export function readKnowledgeConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.KNOWLEDGE_ENABLED === undefined || env.KNOWLEDGE_ENABLED === 'false')
    return null;
  const rerankFlag = env.KNOWLEDGE_RERANK_ENABLED ?? 'false';
  if (
    env.KNOWLEDGE_ENABLED !== 'true' ||
    !['true', 'false'].includes(rerankFlag)
  )
    throw new Error('知识服务须显式启用，重排开关须为 true 或 false');
  const rerankEnabled = rerankFlag === 'true';
  const scoreName = rerankEnabled
    ? 'KNOWLEDGE_MINIMUM_SCORE'
    : 'KNOWLEDGE_MINIMUM_SIMILARITY';
  const score = env[scoreName]?.trim();
  const minimumScore = Number(score);
  if (
    !score ||
    !Number.isFinite(minimumScore) ||
    (!rerankEnabled && (minimumScore < -1 || minimumScore > 1))
  )
    throw new Error('请填写当前检索模式经评测的相关性准入值');

  const useNew =
    hasConnection(env, 'EMBEDDING') ||
    env.EMBEDDING_DIMENSIONS !== undefined ||
    env.EMBEDDING_PROJECT_ALIAS !== undefined ||
    env.MODEL_MODE === 'remote';
  const embedding: ModelConnection & { dimensions: number; project: string } =
    useNew
      ? {
          ...readConnection(env, 'EMBEDDING'),
          dimensions: positive(env, 'EMBEDDING_DIMENSIONS', undefined, 4096),
          project: projectAlias(env, 'EMBEDDING_PROJECT_ALIAS'),
        }
      : {
          protocol: 'google',
          baseURL: googleBaseURL,
          apiKey: required(env, 'GOOGLE_GENERATIVE_AI_API_KEY'),
          model: 'gemini-embedding-001',
          dimensions: 768,
          project: projectAlias(env, 'MODEL_PROJECT_ALIAS'),
        };
  let rerank:
    | {
        protocol: 'siliconflow';
        baseURL: string;
        apiKey: string;
        model: string;
      }
    | undefined;
  if (rerankEnabled) {
    if (hasConnection(env, 'RERANK')) {
      if (env.RERANK_PROTOCOL !== 'siliconflow')
        throw new Error('RERANK_PROTOCOL 必须为 siliconflow');
      rerank = {
        protocol: 'siliconflow',
        baseURL: baseURL(env.RERANK_BASE_URL, 'RERANK_BASE_URL'),
        apiKey: required(env, 'RERANK_API_KEY'),
        model: required(env, 'RERANK_MODEL_ID'),
      };
    } else if (env.MODEL_MODE !== 'remote') {
      rerank = {
        protocol: 'siliconflow',
        baseURL: siliconflowBaseURL,
        apiKey: required(env, 'SILICONFLOW_API_KEY'),
        model: 'BAAI/bge-reranker-v2-m3',
      };
    } else throw new Error('重排已开启，请完整填写 RERANK_* 连接配置');
  }
  const generationProtocol = env.CHAT_PROTOCOL ?? 'google';
  if (generationProtocol !== 'google' && generationProtocol !== 'openai')
    throw new Error('CHAT_PROTOCOL 必须为 google 或 openai');
  const common = {
    embedding,
    generationProtocol: generationProtocol as ModelProtocol,
    embeddingRpm: positive(env, 'EMBEDDING_RPM'),
    embeddingTpm: positive(env, 'EMBEDDING_TPM', undefined, 100_000_000),
    embeddingRpd: positive(env, 'EMBEDDING_RPD'),
    maxConcurrent: positive(env, 'KNOWLEDGE_MAX_CONCURRENT', 1, 4),
    minimumScore,
  };
  if (!rerankEnabled)
    return { ...common, rerankEnabled: false as const, rerank: undefined };
  return {
    ...common,
    rerankEnabled: true as const,
    rerank: rerank!,
    rerankProject: projectAlias(env, 'RERANK_PROJECT_ALIAS'),
    rerankRpm: positive(env, 'RERANK_RPM'),
    rerankTpm: positive(env, 'RERANK_TPM', undefined, 100_000_000),
    rerankRpd: positive(env, 'RERANK_RPD'),
  };
}

export type KnowledgeConfig = NonNullable<
  ReturnType<typeof readKnowledgeConfig>
>;
