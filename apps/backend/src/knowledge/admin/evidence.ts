import { narrowAge } from './passage-age.js';
import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import type { KnowledgeServices } from '../clients.js';
import type { KnowledgeChunk } from '../chunks.js';
import { chunkingVersion } from '../embedding-profile.js';
import { KnowledgeError } from '../errors.js';
import { hash, profile, provider } from './common.js';
import type { DiscoveryRef, Passage, RangeMonths } from '@parenting/contracts';

export const liveSource = sql`(f.chunk_id is null or (
 s.status='ready' and c.parser=s.parser and c.passage->>'creative'='true'
 and (v.fields#>>'{age,minMonths}')::int >= (c.passage#>>'{age,minMonths}')::int
 and (v.fields#>>'{age,maxMonths}')::int <= (c.passage#>>'{age,maxMonths}')::int))`;
export const liveFrom = sql`
 from kb_features f
 join kb_feature_versions v on v.id=f.live_id and v.feature_id=f.id
 left join kb_chunks c on c.id=f.chunk_id left join kb_sources s on s.id=c.source_id`;

export function eligible(k?: KnowledgeServices, sourceId?: string) {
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

export const matches = (months: number) =>
  sql`${months} between (age->>'minMonths')::int and (age->>'maxMonths')::int`;

type Store = Pick<Database, 'select'>;

export async function coverage(
  db: Store,
  k: KnowledgeServices,
  months: number,
  sourceId?: string,
) {
  const rows = await db
    .select({
      age: sql<RangeMonths>`age`,
      path: sql<string[] | null>`passage->'path'`,
      first: sql<string>`split_part(body,chr(10),1)`,
      origin: sql<
        string | null
      >`case when feature then split_part(passage->>'text',chr(10),1) end`,
    })
    .from(eligible(k, sourceId));
  const allowed = rows.filter((r) =>
    applicable(r.age, months, [...(r.path ?? []), r.first, r.origin ?? '']),
  ).length;
  return { allowed, excluded: rows.length - allowed };
}

function applicable(age: RangeMonths, months: number, parts: string[]) {
  if (!age || months < age.minMonths || months > age.maxMonths) return null;
  const range = narrowAge(age, parts);
  return range && months >= range.minMonths && months <= range.maxMonths
    ? range
    : null;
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

function asChunk(
  row: {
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
  },
  months: number,
) {
  const { passage, feature, author, ...base } = row;
  const age = applicable(row.age, months, [
    ...(passage?.path ?? []),
    row.text,
    feature ? (passage?.text ?? '') : '',
  ]);
  if (!age) return null;
  const chunk: KnowledgeChunk = {
    ...base,
    age,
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

export async function discoveryEvidence(
  db: Store,
  services: KnowledgeServices,
  months: number,
  ref: DiscoveryRef,
  question: string,
) {
  if (months > 72) return;
  const [row] = await db.select(columns).from(eligible(services))
    .where(sql`feature and source_id=${ref.sourceId} and version=${ref.version} and ${matches(months)}
 and exists (select 1 from kb_feature_versions v where v.id=evidence.id and v.fields->>'discover'='true')`);
  if (!row || !question.includes(('《' + row.title + '》').normalize('NFKC')))
    return;
  return asChunk(row, months) ?? undefined;
}

export async function candidates(
  db: Store,
  k: KnowledgeServices,
  months: number,
  vector: number[],
  sourceId?: string,
) {
  const distance = sql<number>`embedding <=> ${JSON.stringify(vector)}::vector`;
  const hits: {
    chunk: NonNullable<ReturnType<typeof asChunk>>;
    distance: number;
  }[] = [];
  // 旧索引可能把章节的年龄标宽。按原顺序补取，排除项不占重排名额。
  let after = sql``;
  while (hits.length < 20) {
    const rows = await db
      .select({ ...columns, distance })
      .from(eligible(k, sourceId))
      .where(sql`${matches(months)} ${after}`)
      .orderBy(distance, sql`id`)
      .limit(20);
    for (const row of rows) {
      const { distance, ...data } = row;
      const chunk = asChunk(data, months);
      if (chunk) hits.push({ distance, chunk });
      if (hits.length === 20) break;
    }
    if (rows.length < 20) break;
    const last = rows[rows.length - 1]!;
    after = sql`and (${distance},id) > (${last.distance}::float8,${last.id})`;
  }
  return hits;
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
    const chunk = row && asChunk(row, age);
    if (!chunk)
      throw new KnowledgeError('CITATION_UNAVAILABLE', '依据已失效或月龄不符');
    return chunk;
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
