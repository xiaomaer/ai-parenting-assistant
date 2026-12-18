import {
  isKnowledgeChatAnswer,
  citedReferenceIds,
  type RunResult,
  type KnowledgeReference,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';

import { snapshotSchema } from './run-validity.js';
import { verify } from './admin/evidence.js';
import { KnowledgeError } from './errors.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

// 调用者先核对run归属并持有知识维护锁；不返回完整来源或审批字段。
export async function readRunReferences(
  tx: Transaction,
  input: unknown,
  result?: RunResult,
): Promise<KnowledgeReference[]> {
  // 旧摘录依赖已退役的整卡授权，不能用新版同名资料重新绑定。
  if (result?.answerType === 'knowledge-excerpts')
    throw new KnowledgeError('CITATION_UNAVAILABLE', '旧摘录依据已退役');
  const snapshot = snapshotSchema.parse(input);
  const ids = snapshot.chunks.map((chunk) => chunk.id);
  let chunks = await verify(tx, ids, snapshot.ageMonths);
  if (result?.answerType === 'knowledge-chat') {
    if (
      !isKnowledgeChatAnswer(result) ||
      !result.knowledgeProvided ||
      citedReferenceIds(result).some((id) => !ids.includes(id))
    )
      throw new KnowledgeError(
        'INVALID_SOURCE_SNAPSHOT',
        '生成引用与运行依据不一致',
      );
    const cited = citedReferenceIds(result);
    chunks = cited.map((id) => chunks.find((chunk) => chunk.id === id)!);
  }
  return chunks.map((chunk) => {
    const bound = snapshot.chunks.find((row) => row.id === chunk.id);
    if (
      !chunk.age ||
      bound?.sourceHash !== chunk.sourceHash ||
      bound.sourceId !== chunk.sourceId ||
      bound.version !== chunk.version
    )
      throw new KnowledgeError(
        'INVALID_SOURCE_SNAPSHOT',
        '参考资料与运行依据不一致',
      );
    return {
      id: chunk.id,
      sourceId: chunk.sourceId,
      version: chunk.version,
      title: chunk.title,
      organization: chunk.author,
      excerpt: chunk.text,
      age: chunk.age,
      limitations: chunk.limitations,
      testMaterial: false,
    };
  });
}
