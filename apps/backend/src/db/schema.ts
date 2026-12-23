import {
  index,
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  uuid,
  jsonb,
  uniqueIndex,
  foreignKey,
  primaryKey,
  check,
  customType,
  unique,
  type AnyPgColumn,
  type PgTableExtraConfigValue,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { RunKnowledgeSnapshot } from '../knowledge/run-validity.js';
import type { SummaryItem } from '../context/summary.js';
import type {
  Age,
  CategoryId,
  ActionContext,
  ActionSource,
  ActionFeedback,
  MemoryContext,
  DiscoveryRef,
  DataDeletionReceipt,
  RunResult,
  RunActivity,
  RunReason,
  RunStatus,
} from '@parenting/contracts';

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const categoryFollows = pgTable(
  'category_follows',
  {
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    category: text('category').$type<CategoryId>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.ownerId, table.category] }),
    check(
      'category_follows_category',
      sql`${table.category} IN ('daily-care', 'development', 'communication', 'emotions', 'caregiver')`,
    ),
  ],
);

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('session_user_idx').on(table.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', {
      withTimezone: true,
    }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('account_user_idx').on(table.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
);

export const profiles = pgTable(
  'profiles',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    age: jsonb('age').$type<Age>(),
    version: integer('version').notNull().default(1),
    operationId: text('operation_id'),
    requestHash: text('request_hash'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('profiles_id_owner').on(table.id, table.ownerId),
    index('profiles_owner_idx').on(table.ownerId),
    uniqueIndex('profiles_owner_operation_idx').on(
      table.ownerId,
      table.operationId,
    ),
  ],
);

export const conversations = pgTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    childId: text('child_id').references(() => profiles.id, {
      onDelete: 'no action',
    }),
    subjectName: text('subject_name').notNull(),
    age: jsonb('age').$type<Age>(),
    question: text('question').notNull(),
    historyStartAt: timestamp('history_start_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletionResetVersion: integer('deletion_reset_version')
      .notNull()
      .default(1),
    version: integer('version').notNull().default(1),
    operationId: text('operation_id').notNull(),
    requestHash: text('request_hash').notNull(),
    summaryRevision: integer('summary_revision').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('conversations_id_owner').on(table.id, table.ownerId),
    unique('conversations_id_owner_child').on(
      table.id,
      table.ownerId,
      table.childId,
    ),
    index('conversations_owner_created_idx').on(table.ownerId, table.createdAt),
    uniqueIndex('conversations_owner_operation_idx').on(
      table.ownerId,
      table.operationId,
    ),
  ],
);

export const runs = pgTable(
  'runs',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    originSessionId: text('origin_session_id').notNull(),
    operationId: text('operation_id').notNull(),
    requestHash: text('request_hash').notNull(),
    conversationVersion: integer('conversation_version').notNull(),
    profileVersion: integer('profile_version'),
    contextVersion: text('context_version').notNull(),
    scenario: text('scenario').notNull(),
    inputText: text('input_text'),
    actionContext: jsonb('action_context').$type<ActionContext>(),
    actionPayload: text('action_payload'),
    discoveryRef: jsonb('discovery_ref').$type<DiscoveryRef>(),
    memoryContext: jsonb('memory_context').$type<MemoryContext>(),
    memoryHistoryExcluded: boolean('memory_history_excluded')
      .notNull()
      .default(false),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    mode: text('mode').$type<'fixture' | 'google' | 'remote'>().notNull(),
    project: text('project').notNull(),
    model: text('model').notNull(),
    status: text('status').$type<RunStatus>().notNull(),
    reason: text('reason').$type<RunReason>(),
    deadline: timestamp('deadline', { withTimezone: true }).notNull(),
    result: jsonb('result').$type<RunResult>(),
    activity: jsonb('activity').$type<RunActivity[]>().notNull().default([]),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('runs_source_owner_conversation').on(
      table.id,
      table.ownerId,
      table.conversationId,
    ),
    index('runs_action_context_idx').on(
      sql`(${table.actionContext}->>'actionId')`,
    ),
    index('runs_memory_context_idx')
      .on(sql`(${table.memoryContext}->>'memoryId')`)
      .where(sql`${table.memoryContext} is not null`),
    uniqueIndex('runs_owner_operation_idx').on(
      table.ownerId,
      table.operationId,
    ),
    index('runs_conversation_created_idx').on(
      table.conversationId,
      table.createdAt,
    ),
    index('runs_project_status_idx').on(table.project, table.status),
    check(
      'runs_activity_bound',
      sql`jsonb_typeof(${table.activity}) = 'array' and jsonb_array_length(${table.activity}) <= 32`,
    ),
  ],
);

export const actions = pgTable(
  'actions',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    childId: text('child_id'),
    conversationId: text('conversation_id').notNull(),
    sourceRunId: text('source_run_id').notNull(),
    source: jsonb('source').$type<ActionSource>().notNull(),
    subjectName: text('subject_name').notNull(),
    age: jsonb('age').$type<Age>(),
    sourceCreatedAt: timestamp('source_created_at', {
      withTimezone: true,
    }).notNull(),
    title: text('title').notNull(),
    steps: text('steps').notNull(),
    conditions: text('conditions').notNull(),
    feedback: jsonb('feedback')
      .$type<ActionFeedback>()
      .notNull()
      .default({ attempt: null, helpfulness: null, reason: '' }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('actions_id_owner').on(table.id, table.ownerId),
    foreignKey({
      columns: [table.sourceRunId, table.ownerId, table.conversationId],
      foreignColumns: [runs.id, runs.ownerId, runs.conversationId],
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.childId, table.ownerId],
      foreignColumns: [profiles.id, profiles.ownerId],
    }),
    index('actions_owner_updated_idx').on(
      table.ownerId,
      table.updatedAt,
      table.id,
    ),
    index('actions_source_run_idx').on(table.sourceRunId),
    check('actions_version_positive', sql`${table.version} > 0`),
    check(
      'actions_text_bounds',
      sql`length(${table.title}) between 1 and 120 and length(${table.steps}) between 1 and 10000 and length(${table.conditions}) <= 2000`,
    ),
    check(
      'actions_feedback_values',
      sql`jsonb_typeof(${table.feedback}) = 'object' and (${table.feedback}->>'attempt' is null or ${table.feedback}->>'attempt' in ('not_tried','tried','unsuitable')) and (${table.feedback}->>'helpfulness' is null or ${table.feedback}->>'helpfulness' in ('helpful','unhelpful','uncertain')) and length(${table.feedback}->>'reason') <= 1000`,
    ),
  ],
);

export const actionOperations = pgTable(
  'action_operations',
  {
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    operationId: text('operation_id').notNull(),
    kind: text('kind').notNull(),
    targetId: text('target_id').notNull(),
    requestHash: text('request_hash').notNull(),
    appliedVersion: integer('applied_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.ownerId, table.operationId] })],
);

export const memories = pgTable(
  'memories',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    childId: text('child_id').notNull(),
    sourceConversationId: text('source_conversation_id').notNull(),
    sourceRunId: text('source_run_id').notNull(),
    text: text('text').notNull(),
    version: integer('version').notNull().default(1),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'memories_child_owner_fk',
      columns: [table.childId, table.ownerId],
      foreignColumns: [profiles.id, profiles.ownerId],
    }),
    foreignKey({
      name: 'memories_source_conversation_fk',
      columns: [table.sourceConversationId, table.ownerId, table.childId],
      foreignColumns: [
        conversations.id,
        conversations.ownerId,
        conversations.childId,
      ],
    }),
    foreignKey({
      name: 'memories_source_run_fk',
      columns: [table.sourceRunId, table.ownerId, table.sourceConversationId],
      foreignColumns: [runs.id, runs.ownerId, runs.conversationId],
    }),
    index('memories_owner_child_confirmed_idx').on(
      table.ownerId,
      table.childId,
      table.confirmedAt,
      table.id,
    ),
    check('memories_version_positive', sql`${table.version} > 0`),
    check('memories_text_bound', sql`length(${table.text}) between 1 and 1000`),
  ],
);

export const memoryOperations = pgTable(
  'memory_operations',
  {
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    operationId: text('operation_id').notNull(),
    memoryId: text('memory_id').notNull(),
    requestHash: text('request_hash').notNull(),
  },
  (table) => [primaryKey({ columns: [table.ownerId, table.operationId] })],
);

export const dataDeletionOperations = pgTable(
  'data_deletion_operations',
  {
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    operationId: text('operation_id').notNull(),
    requestHash: text('request_hash').notNull(),
    receipt: jsonb('receipt').$type<DataDeletionReceipt>().notNull(),
    deletedChildCreateOperationId: text('deleted_child_create_operation_id'),
  },
  (table) => [
    primaryKey({ columns: [table.ownerId, table.operationId] }),
    uniqueIndex('data_deletion_child_create_operation_idx').on(
      table.ownerId,
      table.deletedChildCreateOperationId,
    ),
  ],
);

export const accountDeletionReceipts = pgTable('account_deletion_receipts', {
  tokenHash: text('token_hash').primaryKey(),
  completedAt: timestamp('completed_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const accountRecoveryCheckpoint = pgTable(
  'account_recovery_checkpoint',
  {
    singleton: boolean('singleton').primaryKey().default(true),
    journalId: uuid('journal_id').notNull(),
    lastDeletionId: uuid('last_deletion_id'),
  },
  (table) => [check('account_recovery_singleton', sql`${table.singleton}`)],
);

export const conversationBackgrounds = pgTable(
  'conversation_backgrounds',
  {
    conversationId: text('conversation_id').notNull(),
    ownerId: text('owner_id').notNull(),
    version: integer('version').notNull(),
    subjectName: text('subject_name').notNull(),
    age: jsonb('age').$type<Age>(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.version] }),
    foreignKey({
      columns: [table.conversationId, table.ownerId],
      foreignColumns: [conversations.id, conversations.ownerId],
    }).onDelete('cascade'),
  ],
);

export const conversationSummaries = pgTable(
  'conversation_summaries',
  {
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    mode: text('mode').$type<'fixture' | 'google' | 'remote'>().notNull(),
    conversationVersion: integer('conversation_version').notNull(),
    historyStartAt: timestamp('history_start_at', {
      withTimezone: true,
    }).notNull(),
    summaryRevision: integer('summary_revision').notNull(),
    formatVersion: text('format_version').notNull(),
    items: jsonb('items').$type<SummaryItem[]>().notNull(),
    coveredThroughAt: timestamp('covered_through_at', {
      withTimezone: true,
    }).notNull(),
    coveredThroughId: text('covered_through_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    createdByRunId: text('created_by_run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.mode] }),
    index('conversation_summaries_owner_idx').on(table.ownerId),
    check(
      'conversation_summaries_mode_check',
      sql`${table.mode} in ('fixture', 'google', 'remote')`,
    ),
    check(
      'conversation_summaries_items_check',
      sql`jsonb_typeof(${table.items}) = 'array' and jsonb_array_length(${table.items}) between 1 and 8`,
    ),
  ],
);

export const runKnowledge = pgTable('run_knowledge', {
  runId: text('run_id')
    .primaryKey()
    .references(() => runs.id, { onDelete: 'cascade' }),
  snapshot: jsonb('snapshot').$type<RunKnowledgeSnapshot>(),
  invalidatedAt: timestamp('invalidated_at', { withTimezone: true }),
  reason: text('reason').$type<'SOURCE_UNAVAILABLE' | 'CONTEXT_RESET'>(),
});

export const modelQuotaBuckets = pgTable(
  'model_quota_buckets',
  {
    id: text('id').primaryKey(),
    project: text('project').notNull(),
    model: text('model').notNull(),
    dimension: text('dimension').notNull(),
    window: text('window').notNull(),
    reserved: integer('reserved').notNull(),
  },
  (table) => [
    uniqueIndex('model_quota_window_idx').on(
      table.project,
      table.model,
      table.dimension,
      table.window,
    ),
  ],
);

const variableVector = customType<{ data: number[]; driverData: string }>({
  dataType: () => 'vector',
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => JSON.parse(value) as number[],
});

import type {
  SourceInput,
  SourceSummary,
  Passage,
  FeatureFields,
  FeatureDraft,
} from '@parenting/contracts';

const kbDates = () => ({
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

const kbVector = () => ({
  embedding: variableVector('embedding'),
  profile: text('profile'),
});

export const kbSources = pgTable(
  'kb_sources',
  {
    id: text('id').primaryKey(),
    account: text('account').notNull(),
    requestKey: text('request_key').notNull(),
    identity: text('identity').notNull().unique(),
    metadata: jsonb('metadata').$type<SourceInput>().notNull(),
    provider: text('provider').notNull(),
    snapshot: text('snapshot'),
    hash: text('hash'),
    parser: integer('parser').notNull().default(1),
    revision: integer('revision').notNull().default(1),
    status: text('status')
      .$type<SourceSummary['status']>()
      .notNull()
      .default('processing'),
    stage: text('stage').notNull().default('queued'),
    completed: integer('completed').notNull().default(0),
    total: integer('total').notNull().default(0),
    count: integer('count').notNull().default(0),
    error: text('error'),
    token: text('token'),
    lease: timestamp('lease', { withTimezone: true }),
    ...kbDates(),
  },
  (t) => [
    unique().on(t.account, t.requestKey),
    index('kb_queue').on(t.status, t.createdAt),
  ],
);
export const kbChunks = pgTable(
  'kb_chunks',
  {
    id: text('id').primaryKey(),
    sourceId: text('source_id')
      .notNull()
      .references(() => kbSources.id),
    ordinal: integer('ordinal').notNull(),
    parser: integer('parser').notNull(),
    passage: jsonb('passage').$type<Passage>().notNull(),
    ...kbVector(),
    ...kbDates(),
  },
  (t) => [unique().on(t.sourceId, t.parser, t.ordinal)],
);
export const kbFeatures = pgTable(
  'kb_features',
  {
    id: text('id').primaryKey(),
    chunkId: text('chunk_id').references(() => kbChunks.id),
    method: text('method').$type<FeatureDraft['method']>().notNull(),
    revision: integer('revision').notNull().default(1),
    draftId: text('draft_id'),
    liveId: text('live_id'),
    ...kbDates(),
  },
  (t): PgTableExtraConfigValue[] => [
    index('kb_origin').on(t.chunkId),
    foreignKey({
      columns: [t.id, t.liveId],
      foreignColumns: [kbVersions.featureId, kbVersions.id],
      name: 'kb_live_version',
    }),
    foreignKey({
      columns: [t.id, t.draftId],
      foreignColumns: [kbVersions.featureId, kbVersions.id],
      name: 'kb_draft_version',
    }),
  ],
);
export const kbVersions = pgTable(
  'kb_feature_versions',
  {
    id: text('id').primaryKey(),
    featureId: text('feature_id')
      .notNull()
      .references((): AnyPgColumn => kbFeatures.id),
    number: integer('number').notNull(),
    fields: jsonb('fields').$type<FeatureFields>().notNull(),
    status: text('status').notNull().default('draft'),
    requestKey: text('request_key').unique(),
    account: text('account'),
    provider: text('provider'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    ...kbVector(),
    ...kbDates(),
  },
  (t) => [unique().on(t.featureId, t.id), unique().on(t.featureId, t.number)],
);
