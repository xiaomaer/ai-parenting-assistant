import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import type { KnowledgeServices } from '../clients.js';
import type { KnowledgeChunk } from '../chunks.js';
import { chunkingVersion } from '../embedding-profile.js';
import { KnowledgeError } from '../errors.js';
import { hash, profile, provider } from './common.js';
import type { Passage, RangeMonths } from '@parenting/contracts';

export const liveSource = sql`(f.chunk_id is null or (
 s.status='ready' and c.parser=s.parser and c.passage->>'creative'='true'
 and (v.fields#>>'{age,minMonths}')::int >= (c.passage#>>'{age,minMonths}')::int
 and (v.fields#>>'{age,maxMonths}')::int <= (c.passage#>>'{age,maxMonths}')::int))`;
export const liveFrom = sql`
 from kb_features f
 join kb_feature_versions v on v.id=f.live_id and v.feature_id=f.id
 left join kb_chunks c on c.id=f.chunk_id left join kb_sources s on s.id=c.source_id`;

function eligible(k?: KnowledgeServices, sourceId?: string) {
  const config = k
    ? sql`and profile=${profile(k)} and provider=${provider(k)}`
    : sql``;
  const rerank = k?.rerank ? sql`and s.metadata->>'rerank'='true'` : sql``;
  return sql`(select * from (
    select c.id, c.source_id, s.hash as digest, s.revision::text as version,
      s.metadata->>'title' title, s.metadata->>'author' author,
      c.passage->>'text' as body, c.passage->'age' as age,
      c.passage, c.embedding, c.profile, s.provider, false as feature
    from kb_chunks c join kb_sources s on c.source_id=s.id
    where s.status='ready' and c.parser=s.parser and c.passage->>'qa'='true'
      and s.metadata->>'purpose' in ('qa','both')
      and s.metadata->>'embedding'='true' and s.metadata->>'generation'='true'
      ${rerank}
      ${sourceId ? sql`and s.id=${sourceId}` : sql``}
    union all
    select v.id, f.id, v.id, v.number::text,
      v.fields->>'title', v.fields->>'author', v.fields->>'text', v.fields->'age',
      c.passage, v.embedding, v.profile, v.provider, true
    ${liveFrom}
    where ${!sourceId} and v.status='live' and v.fields->>'qa'='true'
      and ${liveSource}
      and (f.chunk_id is null or (
        c.passage->>'qa'='true' and s.provider=v.provider ${rerank}
      ))
  ) candidates where embedding is not null ${config}) evidence`;
}

const matches = (months: number) =>
  sql`${months} between (age->>'minMonths')::int and (age->>'maxMonths')::int`;

type Store = Pick<Database, 'select'>;

export async function coverage(
  db: Store,
  k: KnowledgeServices,
  months: number,
  sourceId?: string,
) {
  const [row] = await db
    .select({
      allowed: sql<number>`count(*) filter(where ${matches(months)})::int`,
      excluded: sql<number>`count(*) filter(where not (${matches(months)}))::int`,
    })
    .from(eligible(k, sourceId));
  return row!;
}

const columns = {
  id: sql<string>`id`,
  sourceId: sql<string>`source_id`,
  sourceHash: sql<string>`digest`,
  version: sql<string>`version`,
  title: sql<string>`title`,
  author: sql<string>`author`,
  text: sql<string>`body`,
  age: sql<RangeMonths>`age`,
  passage: sql<Passage | null>`passage`,
  feature: sql<boolean>`feature`,
};

function asChunk(row: {
  id: string;
  sourceId: string;
  sourceHash: string;
  version: string;
  title: string;
  author: string;
  text: string;
  age: RangeMonths;
  passage: Passage | null;
  feature: boolean;
}) {
  const { passage, feature, author, ...base } = row;
  const chunk: KnowledgeChunk = {
    ...base,
    chunkingVersion,
    textField: 'originalText',
    ordinal: passage?.ordinal ?? 0,
    textHash: hash(row.text),
    headingPath: feature ? [] : (passage?.path ?? []),
    url: '',
    locator: passage?.locator.label ?? '精选正文',
    limitations: passage?.reason || '仅适用于标注月龄，须结合原文条件。',
  };
  return { ...chunk, author, passage, feature };
}

export async function candidates(
  db: Store,
  k: KnowledgeServices,
  months: number,
  vector: number[],
  sourceId?: string,
) {
  const distance = sql<number>`embedding <=> ${JSON.stringify(vector)}::vector`;
  const rows = await db
    .select({ ...columns, distance })
    .from(eligible(k, sourceId))
    .where(matches(months))
    .orderBy(distance, sql`id`)
    .limit(20);
  return rows.map(({ distance, ...row }) => ({
    distance,
    chunk: asChunk(row),
  }));
}

export async function verify(
  db: Store,
  ids: string[],
  age: number | null,
  k?: KnowledgeServices,
) {
  if (age === null || age > 72 || !ids.length)
    throw new KnowledgeError('CITATION_UNAVAILABLE', '缺少适龄依据');
  const rows = await db
    .select(columns)
    .from(eligible(k))
    .where(
      sql`${matches(age)} and id in (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`,`,
      )})`,
    );
  return ids.map((id) => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new KnowledgeError('CITATION_UNAVAILABLE', '依据已失效');
    return asChunk(row);
  });
}

export async function verifySnapshot(
  db: Store,
  chunks: readonly Pick<
    KnowledgeChunk,
    'id' | 'sourceId' | 'version' | 'sourceHash'
  >[],
  age: number | null,
  k?: KnowledgeServices,
) {
  const current = await verify(
    db,
    chunks.map((c) => c.id),
    age,
    k,
  );
  if (
    current.some(
      (c, i) =>
        c.version !== chunks[i]?.version ||
        c.sourceHash !== chunks[i]?.sourceHash ||
        c.sourceId !== chunks[i]?.sourceId,
    )
  )
    throw new KnowledgeError('INVALID_SOURCE_SNAPSHOT', '依据已变化');
  return current;
}
