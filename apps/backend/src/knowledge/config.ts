import { z } from 'zod';

const positive = z.coerce.number().int().positive().max(100_000_000);
const alias = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const common = {
  googleKey: z.string().trim().min(1),
  googleProject: alias,
  embeddingRpm: positive,
  embeddingTpm: positive,
  embeddingRpd: positive,
  maxConcurrent: positive.max(4),
};
const configuration = z.discriminatedUnion('rerankEnabled', [
  z.object({
    ...common,
    rerankEnabled: z.literal(false),
    minimumScore: z.coerce.number().min(-1).max(1),
  }),
  z.object({
    ...common,
    rerankEnabled: z.literal(true),
    minimumScore: z.coerce.number().finite(),
    siliconflowKey: z.string().trim().min(1),
    siliconflowProject: alias,
    rerankRpm: positive,
    rerankTpm: positive,
    rerankRpd: positive,
  }),
]);

export type KnowledgeConfig = z.infer<typeof configuration>;

export function readKnowledgeConfig(
  env: NodeJS.ProcessEnv = process.env,
): KnowledgeConfig | null {
  if (env.KNOWLEDGE_ENABLED === undefined || env.KNOWLEDGE_ENABLED === 'false')
    return null;
  const rerankFlag = env.KNOWLEDGE_RERANK_ENABLED ?? 'false';
  if (
    env.KNOWLEDGE_ENABLED !== 'true' ||
    !['true', 'false'].includes(rerankFlag)
  )
    throw new Error('知识服务须显式启用，重排开关须为 true 或 false');
  const rerankEnabled = rerankFlag === 'true';
  const minimumScore = rerankEnabled
    ? env.KNOWLEDGE_MINIMUM_SCORE
    : env.KNOWLEDGE_MINIMUM_SIMILARITY;
  if (!minimumScore?.trim())
    throw new Error('请填写当前检索模式经评测的相关性准入值');
  const result = configuration.safeParse({
    googleKey: env.GOOGLE_GENERATIVE_AI_API_KEY,
    googleProject: env.MODEL_PROJECT_ALIAS,
    embeddingRpm: env.EMBEDDING_RPM,
    embeddingTpm: env.EMBEDDING_TPM,
    embeddingRpd: env.EMBEDDING_RPD,
    maxConcurrent: env.KNOWLEDGE_MAX_CONCURRENT ?? '1',
    rerankEnabled,
    minimumScore,
    ...(rerankEnabled
      ? {
          siliconflowKey: env.SILICONFLOW_API_KEY,
          siliconflowProject: env.RERANK_PROJECT_ALIAS,
          rerankRpm: env.RERANK_RPM,
          rerankTpm: env.RERANK_TPM,
          rerankRpd: env.RERANK_RPD,
        }
      : {}),
  });
  if (!result.success)
    throw new Error(
      '知识服务配置缺失或无效，请检查已启用服务的凭据、项目别名与独立配额',
    );
  return result.data;
}
