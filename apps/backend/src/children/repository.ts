import { readBackground } from './backgrounds.js';
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  getAgeError,
  needsAgeConfirmation,
  todayInShanghai,
  type Age,
  type ChildCreate,
  type ChildUpdate,
  type ConversationCreate,
  type ConversationUpdate,
  type Pagination,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import {
  conversations,
  dataDeletionOperations,
  profiles,
} from '../db/schema.js';
import { lockChildCreateOperation } from './create-operation.js';

const childFields = {
  id: profiles.id,
  displayName: profiles.displayName,
  age: profiles.age,
  version: profiles.version,
  createdAt: profiles.createdAt,
};
const conversationFields = {
  id: conversations.id,
  childId: conversations.childId,
  subjectName: conversations.subjectName,
  age: conversations.age,
  question: conversations.question,
  version: conversations.version,
  createdAt: conversations.createdAt,
};
export class ContextError extends Error {
  constructor(
    public statusCode: number,
    public code:
      'NOT_FOUND' | 'CONFLICT' | 'BAD_REQUEST' | 'AGE_CONFIRMATION_REQUIRED',
    message: string,
  ) {
    super(message);
  }
}

const notFound = () => new ContextError(404, 'NOT_FOUND', '接口不存在');

const conflict = () =>
  new ContextError(
    409,
    'CONFLICT',
    '资料已变化或操作编号已被使用，请重新加载后确认',
  );

function validateAge(age: Age | null, current = false) {
  const error = getAgeError(age);
  if (error) throw new ContextError(400, 'BAD_REQUEST', error);
  if (current && needsAgeConfirmation(age))
    throw new ContextError(
      409,
      'AGE_CONFIRMATION_REQUIRED',
      '请重新确认本次使用的年龄',
    );
}

function hash(body: object) {
  // Schema 限定字段，递归排序使 JSON 属性顺序不影响重试判定。
  const canonical = (value: unknown): unknown =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value;

  return createHash('sha256')
    .update(JSON.stringify(canonical(body)))
    .digest('hex');
}

function page<T>(rows: T[], limit: number) {
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

export function contextRepository(db: Database) {
  const getChild = async (ownerId: string, id: string) =>
    (
      await db
        .select(childFields)
        .from(profiles)
        .where(and(eq(profiles.ownerId, ownerId), eq(profiles.id, id)))
    )[0];

  return {
    getChild,
    listChildren: async (ownerId: string, { limit, offset }: Pagination) =>
      page(
        await db
          .select(childFields)
          .from(profiles)
          .where(eq(profiles.ownerId, ownerId))
          .orderBy(asc(profiles.createdAt), asc(profiles.id))
          .limit(limit + 1)
          .offset(offset),
        limit,
      ),
    async createChild(ownerId: string, input: ChildCreate) {
      const body = { ...input, displayName: input.displayName.trim() };
      const requestHash = hash(body);
      return db.transaction(async (tx) => {
        await lockChildCreateOperation(tx, ownerId, input.operationId);
        const [deleted] = await tx
          .select({ id: dataDeletionOperations.operationId })
          .from(dataDeletionOperations)
          .where(
            and(
              eq(dataDeletionOperations.ownerId, ownerId),
              eq(
                dataDeletionOperations.deletedChildCreateOperationId,
                input.operationId,
              ),
            ),
          );
        if (deleted) throw conflict();
        const [existing] = await tx
          .select({ ...childFields, requestHash: profiles.requestHash })
          .from(profiles)
          .where(
            and(
              eq(profiles.ownerId, ownerId),
              eq(profiles.operationId, input.operationId),
            ),
          );
        // 成功请求重试不因日期变化被拒绝；首次写入仍校验年龄。
        if (existing) {
          const { requestHash: storedHash, ...child } = existing;
          if (storedHash !== requestHash) throw conflict();
          return child;
        }
        validateAge(body.age);
        const [child] = await tx
          .insert(profiles)
          .values({ ...body, ownerId, id: randomUUID(), requestHash })
          .returning(childFields);
        return child!;
      });
    },
    async updateChild(ownerId: string, id: string, input: ChildUpdate) {
      if (!(await getChild(ownerId, id))) throw notFound();
      validateAge(input.age);
      const [row] = await db
        .update(profiles)
        .set({
          displayName: input.displayName.trim(),
          age: input.age,
          version: sql`${profiles.version} + 1`,
        })
        .where(
          and(
            eq(profiles.ownerId, ownerId),
            eq(profiles.id, id),
            eq(profiles.version, input.expectedVersion),
          ),
        )
        .returning(childFields);
      if (!row) throw conflict();
      return row;
    },
    listConversations: async (ownerId: string, { limit, offset }: Pagination) =>
      page(
        await db
          .select(conversationFields)
          .from(conversations)
          .where(eq(conversations.ownerId, ownerId))
          .orderBy(desc(conversations.createdAt), desc(conversations.id))
          .limit(limit + 1)
          .offset(offset),
        limit,
      ),
    async getConversation(ownerId: string, id: string) {
      const [row] = await db
        .select()
        .from(conversations)
        .where(
          and(eq(conversations.ownerId, ownerId), eq(conversations.id, id)),
        );
      const background = row ? await readBackground(db, row) : null;
      return row
        ? {
            id: row.id,
            childId: row.childId,
            subjectName: row.subjectName,
            age: row.age,
            question: row.question,
            version: row.version,
            createdAt: row.createdAt,
            backgroundStartedAt: background!.startedAt.toISOString(),
            currentChild: row.childId
              ? ((await getChild(ownerId, row.childId)) ?? null)
              : null,
          }
        : undefined;
    },
    async createConversation(ownerId: string, input: ConversationCreate) {
      const body = { ...input, question: input.question.trim() };
      const requestHash = hash(body);
      return db.transaction(async (tx) => {
        const where = and(
          eq(conversations.ownerId, ownerId),
          eq(conversations.operationId, input.operationId),
        );
        const existing = (
          await tx.select().from(conversations).where(where)
        )[0];
        if (existing) {
          if (existing.requestHash !== requestHash) throw conflict();
          return (
            await tx.select(conversationFields).from(conversations).where(where)
          )[0]!;
        }
        let age: Age | null;
        let childId: string | null = null;
        let subjectName = '临时对象';
        if (input.kind === 'child') {
          const [child] = await tx
            .select()
            .from(profiles)
            .where(
              and(
                eq(profiles.ownerId, ownerId),
                eq(profiles.id, input.childId),
              ),
            )
            .for('update');
          if (!child) throw notFound();
          if (child.version !== input.childVersion) throw conflict();
          childId = child.id;
          subjectName = child.displayName;
          age = child.age;
          if (age?.kind === 'manual' && input.confirmedOn === todayInShanghai())
            age = { ...age, observedOn: input.confirmedOn };
        } else age = input.age;
        validateAge(age, true);
        await tx
          .insert(conversations)
          .values({
            id: randomUUID(),
            ownerId,
            operationId: input.operationId,
            requestHash,
            childId,
            subjectName,
            age,
            question: body.question,
          })
          .onConflictDoNothing({
            target: [conversations.ownerId, conversations.operationId],
          });
        const [row] = await tx.select().from(conversations).where(where);
        if (row!.requestHash !== requestHash) throw conflict();
        return (
          await tx.select(conversationFields).from(conversations).where(where)
        )[0]!;
      });
    },
    async updateConversation(
      ownerId: string,
      id: string,
      input: ConversationUpdate,
    ) {
      const where = and(
        eq(conversations.ownerId, ownerId),
        eq(conversations.id, id),
      );
      if (
        !(
          await db
            .select({ id: conversations.id })
            .from(conversations)
            .where(where)
        )[0]
      )
        throw notFound();
      throw new ContextError(
        409,
        'CONFLICT',
        '首次发送后本次背景已固定，如需调整请新建对话',
      );
    },
  };
}
