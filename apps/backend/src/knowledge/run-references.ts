import { and, eq, or } from 'drizzle-orm';
import {
  isKnowledgeExcerptsAnswer,
  isKnowledgeChatAnswer,
  citedReferenceIds,
  type RunResult,
  type KnowledgeReference,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { knowledgeDocumentVersions } from '../db/schema.js';
import { snapshotSchema } from './run-validity.js';
import { validateKnowledgeCitations } from './vector-repository.js';
import { completeShortCards } from './excerpts.js';
import { KnowledgeError } from './errors.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

// 调用者先核对run归属并持有知识维护锁；不返回完整来源或审批字段。
export async function readRunReferences(
  tx: Transaction,
  input: unknown,
  result?: RunResult,
): Promise<KnowledgeReference[]> {
  const snapshot = snapshotSchema.parse(input);
  const ids = snapshot.chunks.map((chunk) => chunk.id);
  let chunks = await validateKnowledgeCitations(
    tx,
    ids,
    ids,
    snapshot.ageMonths,
    snapshot.purposes,
  );
  if (result?.answerType === 'knowledge-excerpts') {
    if (
      !isKnowledgeExcerptsAnswer(result) ||
      result.referenceIds.length !== ids.length ||
      new Set(ids).size !== ids.length ||
      result.referenceIds.some((id) => !ids.includes(id)) ||
      (await completeShortCards(tx, chunks)).length !== chunks.length
    )
      throw new KnowledgeError(
        'INVALID_SOURCE_SNAPSHOT',
        '摘录资料与绑定不一致',
      );
    chunks = result.referenceIds.map((id) =>
      chunks.find((chunk) => chunk.id === id)!,
    );
  }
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
  const versions = await tx
    .select({
      sourceId: knowledgeDocumentVersions.sourceId,
      version: knowledgeDocumentVersions.version,
      hash: knowledgeDocumentVersions.hash,
      metadata: knowledgeDocumentVersions.metadata,
    })
    .from(knowledgeDocumentVersions)
    .where(
      or(
        ...snapshot.chunks.map((chunk) =>
          and(
            eq(knowledgeDocumentVersions.sourceId, chunk.sourceId),
            eq(knowledgeDocumentVersions.version, chunk.version),
            eq(knowledgeDocumentVersions.hash, chunk.sourceHash),
          ),
        ),
      ),
    );
  return chunks.map((chunk) => {
    const bound = snapshot.chunks.find((item) => item.id === chunk.id);
    const source = versions.find(
      (item) =>
        item.sourceId === chunk.sourceId &&
        item.version === chunk.version &&
        item.hash === chunk.sourceHash,
    );
    if (
      !source ||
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
      ...(result?.answerType === 'knowledge-chat'
        ? {
            version: chunk.version,
            ...(source.metadata.publishedAt !== 'unknown'
              ? { publishedAt: source.metadata.publishedAt }
              : {}),
            ...(!new URL(chunk.url).hostname.endsWith('.invalid')
              ? { url: chunk.url }
              : {}),
          }
        : {}),
      id: chunk.id,
      sourceId: chunk.sourceId,
      title: chunk.title,
      organization: source.metadata.organization,
      excerpt: chunk.text,
      age: chunk.age,
      limitations: chunk.limitations,
      testMaterial: new URL(chunk.url).hostname.endsWith('.invalid'),
    };
  });
}
