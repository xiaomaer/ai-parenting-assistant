import assert from 'node:assert/strict';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { todayInShanghai } from '@parenting/contracts';
import { knowledgeJobs } from '../../src/db/schema.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import { preflight } from '../../src/knowledge/admin/inspection.js';
import {
  createIndexWorker,
  enqueueIndex,
} from '../../src/knowledge/admin/jobs.js';
import { parseManifest } from '../../src/knowledge/manifest.js';
import { createKnowledgeRepository } from '../../src/knowledge/repository.js';
import { retrieveKnowledge } from '../../src/knowledge/pipeline.js';
import { createKnowledgeDatabase } from '../helpers/knowledge-database.js';

test(
  '管理后台真实索引与检索最小联调（项目自编合成资料）',
  { skip: process.env.KNOWLEDGE_ADMIN_REAL_EVAL !== 'true', timeout: 190000 },
  async (t) => {
    const config = readKnowledgeConfig();
    assert.ok(config, '需要显式启用现有知识服务配置');
    const { db } = await createKnowledgeDatabase(t);
    const date = todayInShanghai();

    const evidence = () => ({
      status: 'allowed',
      basis:
        '项目自编合成软件测试文本，本次实现授权内的隔离联调，不含第三方正文或个人资料。',
      url: 'https://example.invalid/self-authored-software-test',
      checkedAt: date,
    });

    const review = {
      reviewer: 'Codex 自编合成软件测试，非独立人工或专业复核',
      reviewedAt: date,
    };
    const input = {
      kind: 'public-knowledge',
      sourceId: 'ADMIN-REAL-SELF-AUTHORED',
      version: 'v1',
      title: '知识库后台软件连通测试',
      organization: '项目自编合成软件测试，非权威来源',
      url: 'https://example.invalid/self-authored-software-test',
      publishedAt: 'unknown',
      checkedAt: date,
      locator: '本测试源代码中的自编短卡',
      originalText:
        '本卡仅用于软件连通性测试。标识词：蓝色圆片归档。不含养育建议或个人信息。',
      chineseText: null,
      age: { minMonths: 0, maxMonths: 72 },
      topics: ['软件测试'],
      region: '仅隔离测试库',
      limitations: '仅验证软件索引和检索，不是养育资料、专业审阅或第三方授权。',
      maintainer: 'Codex 合成软件测试',
      permissions: {
        storage: evidence(),
        adaptation: evidence(),
        embedding: evidence(),
        retention: 'purge-on-withdrawal',
      },
      contentReview: review,
      professionalReview: {
        required: false,
        reason: '不含养育结论，仅软件合成测试',
      },
      approval: {
        status: 'approved',
        approver: '本次开发验证授权，仅限项目自编合成测试',
        approvedAt: date,
        scope:
          '隔离数据库及当前已配置知识服务的最小索引、检索联调，不操作日常资料。',
      },
      retrievalPolicy: {
        chunkingVersion: 'structure-v1',
        purposes: {
          localRetrieval: evidence(),
          remoteEmbedding: { ...evidence(), provider: 'google' },
          remoteRerank: { ...evidence(), provider: 'siliconflow' },
          remoteGeneration: { ...evidence(), provider: 'google' },
        },
        chunks: [],
        review,
      },
    };
    const checked = await preflight(db, input, config.rerankEnabled, [
      input.age,
    ]);
    assert.equal(checked.valid, true, JSON.stringify(checked.issues));
    const manifest = parseManifest(checked.manifest);
    await createKnowledgeRepository(db).import(manifest, 0);
    const services = createKnowledgeServices(db, config);
    const job = await enqueueIndex(
      db,
      'self-authored-real-eval',
      manifest.sourceId,
      checked.hash!,
      'self-authored-real-eval',
    );
    const worker = createIndexWorker(db, services);
    try {
      await worker.tick();
    } finally {
      await worker.close();
    }
    const [stored] = await db
      .select()
      .from(knowledgeJobs)
      .where(eq(knowledgeJobs.id, job.id));
    assert.equal(
      stored!.status,
      'completed',
      stored!.errorCode ?? '索引未完成',
    );
    const selected = await retrieveKnowledge(
      db,
      services,
      `${manifest.title}\n${manifest.originalText}`,
      30,
      AbortSignal.timeout(90000),
      async () => {},
    );
    assert.deepEqual(
      selected.map((card) => card.sourceId),
      [manifest.sourceId],
    );
    console.info(
      JSON.stringify({
        kind: 'real-api',
        indexedSources: 1,
        retrievedCards: selected.length,
        rerankEnabled: config.rerankEnabled,
        chatGenerationRequests: 0,
        dailyKnowledgeChanged: false,
      }),
    );
  },
);
