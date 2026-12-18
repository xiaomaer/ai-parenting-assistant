import { editSchema, editSource } from './edit.js';
import { recordedRecoveryMutation } from '../../data-deletions/account-recovery.js';
import { unpublish } from './withdrawal.js';
import type { AccountRecoveryJournal } from '../../data-deletions/recovery-journal.js';
import { randomUUID } from 'node:crypto';
import { open, writeFile, readFile, unlink, rename } from 'node:fs/promises';
import { and, eq, isNull, sql, lt, gt } from 'drizzle-orm';
import {
  kbSources as s,
  kbChunks as c,
  kbVersions as v,
} from '../../db/schema.js';
import type { Database } from '../../db/client.js';
import type { KnowledgeServices } from '../clients.js';
import { lockKnowledgeMutation } from '../mutation-lock.js';
import { reconcileRunKnowledge } from '../run-validity.js';
import {
  conflict,
  LibraryError,
  hash,
  profile,
  provider,
  embedDocument,
  requireService,
  summary,
  age,
  revision,
  required,
  type Source,
} from './common.js';
import { article, pathFor } from './storage.js';
import { parseFile } from './parse.js';
import { segment, type Block } from './segment.js';
import { z } from 'zod';

const next = sql`${s.revision}+1`;
const lease = sql`clock_timestamp()+interval '120 seconds'`;

export async function processNext(db: Database, k: KnowledgeServices | null) {
  const token = randomUUID();
  const job = await db.transaction(async (tx) => {
    await tx
      .update(v)
      .set({ status: 'failed' })
      .where(
        and(
          eq(v.status, 'publishing'),
          lt(v.updatedAt, sql`clock_timestamp()-interval '2 minutes'`),
        ),
      );

    await tx
      .update(s)
      .set({
        token: null,
        status: 'failed',
        error: '任务中断，请重试',
        lease: null,
        revision: next,
      })
      .where(
        and(eq(s.status, 'processing'), lt(s.lease, sql`clock_timestamp()`)),
      );
    const [row] = await tx
      .select()
      .from(s)
      .where(and(eq(s.status, 'processing'), isNull(s.token)))
      .orderBy(s.createdAt)
      .limit(1)
      .for('update', { skipLocked: true });
    if (!row) return;
    await tx.update(s).set({ token, lease }).where(eq(s.id, row.id));
    return row;
  });
  if (!job) return;
  const owned = and(
    eq(s.id, job.id),
    eq(s.token, token),
    eq(s.status, 'processing'),
    gt(s.lease, sql`clock_timestamp()`),
  );

  async function update(values: Partial<Source>) {
    const [result] = await db
      .update(s)
      .set({ lease, ...values })
      .where(owned)
      .returning({ id: s.id });
    if (!result) conflict();
  }

  let stage = 'fetch';
  try {
    if (!job.snapshot) {
      await update({ stage });
      const page = await article(job.metadata.origin);
      const snapshot = randomUUID();
      const created: string[] = [];

      async function save(name: string, data: Buffer | string) {
        const file = pathFor(name);
        await using handle = await open(file, 'wx', 0o600);
        created.push(file);
        await handle.writeFile(data);
      }

      job.hash = hash(page.data);
      job.snapshot = snapshot;
      try {
        await save(snapshot, page.data);
        await save(
          snapshot + '.json',
          JSON.stringify({ url: page.url, at: page.at, hash: job.hash }),
        );
        await update({ hash: job.hash, snapshot });
      } catch (error) {
        await Promise.all(created.map((file) => unlink(file)));
        throw error;
      }
    }
    stage = 'parse';
    await update({ stage });
    const file = pathFor(job.snapshot);
    if (hash(await readFile(file)) !== job.hash) throw Error('HASH');
    const cache = pathFor(job.snapshot + '.v' + job.parser + '.blocks');
    let blocks: Block[];
    try {
      blocks = JSON.parse(await readFile(cache, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      blocks = await parseFile(
        file,
        job.metadata.format,
        async (completed, total) => {
          await update({ completed, total });
        },
      );
      if (!blocks.length) throw Error('PARSE');
      const temp = pathFor(token + '.part');
      await writeFile(temp, JSON.stringify(blocks), {
        flag: 'wx',
        mode: 0o600,
      });
      await db.transaction(async (tx) => {
        const [locked] = await tx
          .select({ id: s.id })
          .from(s)
          .where(owned)
          .for('update');
        if (!locked) conflict();
        await rename(temp, cache);
      });
    }
    stage = 'split';
    await update({ stage, completed: 0, total: 0 });
    const passages = segment(
      blocks,
      job.metadata,
      job.id,
      job.parser === 1 ? job.hash! : job.parser + '-' + job.hash,
      !!k?.rerank,
    );
    if (!passages.length || passages.length > 40000) throw Error('LIMIT');
    const indexed = passages.filter((p) => p.qa);
    if (job.provider !== provider(k) && indexed.length) throw Error('PROVIDER');
    const existing = await db
      .select({ id: c.id, profile: c.profile })
      .from(c)
      .where(eq(c.sourceId, job.id));
    const prior = new Map(existing.map((row) => [row.id, row.profile]));
    stage = 'index';
    let completed = 0;
    await update({ stage, count: passages.length, total: indexed.length });
    for (const passage of passages) {
      const { id, sourceId, ordinal, path, text } = passage;
      let vector = {};
      if (passage.qa) {
        await update({ completed });
        const service = requireService(k);
        if (prior.get(id) !== profile(service))
          vector = await embedDocument(
            service,
            [job.metadata.title, ...path, text].join('\n'),
          );
        completed++;
      }
      await db.transaction(async (tx) => {
        const [current] = await tx
          .update(s)
          .set({ completed, lease })
          .where(owned)
          .returning({ id: s.id });
        if (!current) conflict();
        await tx
          .insert(c)
          .values({
            id,
            sourceId,
            ordinal,
            parser: job.parser,
            passage,
            ...vector,
          })
          .onConflictDoUpdate({ target: c.id, set: { passage, ...vector } });
      });
    }
    await update({
      status: passages.some((p) => p.qa || p.creative) ? 'ready' : 'internal',
      stage: 'done',
      lease: null,
      token: null,
      revision: job.revision + 1,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    const messages: Record<string, string> = {
      PASSWORD: '请更换未加密 PDF',
      REVISION: '请接受或拒绝修订后重新导入',
      ENCODING: '请转存 UTF-8 后重新导入',
      LIMIT: '资料过大，请拆分后导入',
      PROVIDER: '服务配置变化，请重新确认授权并导入',
    };
    await db
      .update(s)
      .set({
        status: 'failed',
        stage,
        error:
          messages[reason] ??
          (stage === 'fetch'
            ? '无法获取公开正文，请上传文件或粘贴'
            : stage === 'index'
              ? '索引未完成，请检查服务和额度后重试'
              : '未能解析，请检查格式或更换资料'),
        token: null,
        lease: null,
        revision: next,
      })
      .where(owned);
  }
}

const actionSchema = z.union([
  editSchema,
  z.strictObject({
    action: z.enum(['disable', 'retry', 'restore', 'delete']),
    revision,
  }),
  z.strictObject({
    action: z.literal('setAge'),
    revision,
    age,
    ageBasis: required,
  }),
]);

export async function action(
  db: Database,
  id: string,
  body: unknown,
  journal?: AccountRecoveryJournal,
) {
  const input = actionSchema.parse(body);
  return recordedRecoveryMutation(db, journal, async (tx, prepare) => {
    await lockKnowledgeMutation(tx);
    const [row] = await tx
      .select()
      .from(s)
      .where(and(eq(s.id, id), eq(s.revision, input.revision)))
      .for('update');
    if (!row || row.stage === 'deleted') conflict();
    const a = input.action;
    const stop = a === 'disable' || a === 'delete';
    if (
      a === 'disable'
        ? row.status === 'disabled'
        : a === 'retry'
          ? row.status !== 'failed'
          : a === 'restore'
            ? row.status !== 'disabled'
            : (a === 'setAge' || a === 'edit') &&
              !['ready', 'internal'].includes(row.status)
    )
      conflict();
    const withdraw = stop || a === 'setAge' || a === 'edit';
    const edit = input.action === 'edit' ? editSource(row, input) : undefined;
    if (edit && edit.identity !== row.identity) {
      const [duplicate] = await tx
        .select({ id: s.id })
        .from(s)
        .where(eq(s.identity, edit.identity));
      if (duplicate)
        throw new LibraryError(409, '已有相同资料，请核对后再保存');
    }
    if (withdraw) {
      await prepare({
        kind: 'library',
        target: a === 'delete' ? 'deletedSource' : 'source',
        targetId: id,
      });
      await unpublish(tx, 'source', id);
    }
    const [result] = await tx
      .update(s)
      .set({
        metadata:
          input.action === 'setAge'
            ? { ...row.metadata, age: input.age, ageBasis: input.ageBasis }
            : row.metadata,
        identity: a === 'delete' ? 'deleted:' + id : undefined,
        ...edit,
        status: stop ? 'disabled' : 'processing',
        stage: a === 'delete' ? 'deleted' : stop ? 'disabled' : 'queued',
        completed: 0,
        total: 0,
        error: null,
        revision: next,
        token: null,
        lease: null,
      })
      .where(eq(s.id, id))
      .returning();
    if (withdraw) await reconcileRunKnowledge(tx);
    if (input.action === 'edit' && input.text !== undefined) {
      await writeFile(pathFor(result!.snapshot!), input.text, {
        flag: 'wx',
        mode: 0o600,
      });
    }
    return summary(result!);
  });
}
