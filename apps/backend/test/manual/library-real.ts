import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readModelConfig } from '../../src/models/config.js';
import { createModels } from '../../src/models/models.js';
import { readKnowledgeConfig } from '../../src/knowledge/config.js';
import { createKnowledgeServices } from '../../src/knowledge/services.js';
import { processNext } from '../../src/knowledge/admin/worker.js';
import { candidates } from '../../src/knowledge/admin/evidence.js';
import { supportedDetails } from '../../src/knowledge/claim-checks.js';
import { createExcerptApp, readFrames } from '../helpers/excerpt-app.js';

const samples = [
  [
    '收玩具前的过渡提醒',
    '游戏快结束时，先告诉孩子下一步要收玩具。可以说“这辆车开回车库，就一起收积木”。如果孩子还没准备好，先听听他的想法，不强迫。',
  ],
  [
    '亲子共读时怎么翻页',
    '和孩子一起读绘本时，可以让孩子自己翻页。孩子停在喜欢的画面时，等他看完再翻，不催促。',
  ],
] as const;
const probes = [
  ['孩子玩完不肯收玩具，怎么提前提醒？', 0],
  ['看绘本时孩子盯着一页不愿往下翻，要催他吗？', 1],
  ['孩子不肯结束游戏，如何预告接下来要把积木放回去？', 0],
  ['下雨天出门怎么选雨靴？', null],
] as const;

const claimProbes = [
  probes[0],
  ['游戏快结束时，孩子还没准备好收玩具，要强迫他收起来吗？', 0],
  ['和孩子一起读绘本，孩子停在喜欢的画面时，什么时候再翻页？', 1],
  ['游戏快结束时提前告诉孩子要收玩具，能保证孩子更快收好吗？', 0],
  ['收玩具前怎么做过渡提醒？请只给出资料里的那句示例话术。', 0],
] as const;

const newSources = [
  [
    '亲子画画时家长怎样参与',
    '亲子画画时，先让孩子自己选颜色。只有孩子主动邀请时，家长才可以加入画画。不要替孩子改画。',
  ],
  [
    '一起整理袜子',
    '整理袜子时，先把袜子摊开。请孩子找出图案相同的两只袜子。可以说“哪两只袜子的图案一样？”如果孩子不想继续，就先停下来。',
  ],
] as const;
const newQuestions = [
  ['亲子画画时，家长什么时候才可以加入画画？', 0],
  ['和孩子一起画画时，颜色让谁选？家长要不要替孩子改画？', 0],
  ['整理袜子时怎么引导孩子找出图案相同的两只袜子？请分两句话告诉我做法。', 1],
  ['一起整理袜子时，我想让孩子配对。请只给出资料里问袜子图案的原话。', 1],
  ['一起整理袜子找相同图案时，孩子不想继续怎么办？资料规定每次要玩多久吗？', 1],
] as const;

test('知识库真实导入、阈值、提炼与引用', { timeout: 360000 }, async (t) => {
  assert.equal(process.env.KNOWLEDGE_LIBRARY_REAL, 'true');
  const cfg = readKnowledgeConfig();
  const model = {
    ...readModelConfig(),
    weatherEnabled: false,
    contextSummaryEnabled: false,
  };
  assert.ok(cfg && !cfg.rerankEnabled && model.mode === 'remote');
  const retry = process.env.KNOWLEDGE_LIBRARY_RETEST === 'true';
  const coverage = process.env.KNOWLEDGE_COVERAGE_REAL;
  assert.ok(
    coverage === undefined || coverage === 'original' || coverage === 'new',
  );
  const claims = !!coverage || process.env.KNOWLEDGE_CLAIMS_REAL === 'true';
  assert.ok(!claims || !retry);
  const corpus =
    coverage === 'new' ? newSources : retry ? samples.slice(0, 1) : samples;
  const focus = process.env.KNOWLEDGE_GAPS_RETEST === 'true';
  assert.ok(!focus || coverage);
  const limit = retry || focus ? 7 : 20;
  const bank = coverage === 'new' ? newQuestions : claimProbes;
  const questions = focus
    ? ([coverage === 'new' ? newQuestions[4] : claimProbes[1]] as const)
    : bank;
  const dir = await mkdtemp(join(tmpdir(), 'library-real-'));
  process.env.KNOWLEDGE_STORAGE_DIR = dir;
  const report = join(tmpdir(), 'library-' + randomUUID() + '.json');
  console.log('验收记录', report);
  const http: { stage: string; status: number | null; ms: number }[] = [];
  const results: object[] = [];

  const save = () =>
    writeFile(
      report,
      JSON.stringify(
        {
          started,
          model: model.model,
          embedding: cfg.embedding.model,
          dimensions: cfg.embedding.dimensions,
          minimumScore: cfg.minimumScore,
          rerank: false,
          samples: corpus,
          coverage,
          probes: claims ? questions : retry ? [] : probes,
          http,
          results,
        },
        null,
        2,
      ) + '\n',
      { mode: 0o600 },
    );

  const started = new Date().toISOString();
  const original = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = original;
    await save();
    await rm(dir, { recursive: true, force: true });
  });
  let last = 0;
  globalThis.fetch = async (input, init) => {
    await delay(Math.max(0, last + 1700 - Date.now()), undefined, {
      signal: init?.signal ?? undefined,
    });
    const url = String(input);
    assert.ok(
      url.startsWith(cfg.embedding.baseURL + '/') ||
        url.startsWith(model.baseURL + '/'),
    );
    assert.ok(http.length < limit, '本轮到达上限');
    const stage = url.includes(':countTokens')
      ? 'countTokens'
      : /embedContent|batchEmbedContents/.test(url)
        ? 'embedding'
        : 'generation';
    const entry = { stage, status: null as number | null, ms: 0 };
    http.push(entry);
    last = Date.now();
    try {
      const response = await original(input, init);
      entry.status = response.status;
      return response;
    } finally {
      entry.ms = Date.now() - last;
      console.log(stage, entry.status, entry.ms);
      await save();
    }
  };
  const admins = new Set<string>();
  const adapter = createModels(model, fetch);
  let provided: number[] = [];
  let modelText = '';
  let generationComplete = false;
  const fx = await createExcerptApp(
    t,
    model,
    claims
      ? {
          ...adapter,
          async *generate(...args) {
            const input = args[0];
            assert.ok(typeof input !== 'string');
            provided = (input.knowledge ?? []).map((chunk) =>
              corpus.findIndex(([, text]) => text === chunk.text),
            );
            assert.ok(provided.every((index) => index >= 0));
            for await (const part of adapter.generate(...args)) {
              if (coverage && 'delta' in part) modelText += part.delta;
              yield part;
            }
            generationComplete = true;
          },
        }
      : adapter,
    undefined,
    admins,
  );
  admins.add(fx.owner.id);
  const svc = createKnowledgeServices(fx.db, cfg, fetch);
  let scores: number[] = [];
  Object.assign(fx.knowledge, svc, {
    embed: async (...args: Parameters<typeof svc.embed>) => {
      const vector = await svc.embed(...args);
      if (args[1] === 'RETRIEVAL_QUERY') {
        const ranked = await candidates(fx.db, svc, 30, vector);
        scores = corpus.map(
          ([, text]) => 1 - ranked.find((x) => x.chunk.text === text)!.distance,
        );
      }
      return vector;
    },
  });

  async function admin(path: string, payload?: object) {
    const r = await fx.call(
      payload ? 'POST' : 'GET',
      '/api/admin/knowledge' + path,
      payload,
    );
    assert.ok(
      r.statusCode < 300,
      path + ' ' + r.statusCode + ' ' + r.json().message,
    );
    return r.json();
  }

  const chunks: string[] = [];
  const ids: string[] = [];
  for (const [title, text] of corpus) {
    const source = await admin('/sources', {
      metadata: {
        requestKey: randomUUID(),
        title,
        format: 'paste',
        author: '自编',
        origin: '虚构联调',
        topic: '互动',
        age: { minMonths: 24, maxMonths: 36 },
        ageBasis: '自编示例设定',
        purpose: 'both',
        storage: true,
        embedding: true,
        generation: true,
        rerank: false,
        review: 'ordinary',
        reviewBasis: '',
      },
      text,
    });
    await processNext(fx.db, fx.knowledge);
    const detail = await admin('/sources/' + source.id);
    results.push({
      title,
      status: detail.source.status,
      stage: detail.source.stage,
      error: detail.source.error,
    });
    assert.equal(detail.source.status, 'ready');
    chunks.push(detail.items[0].id);
    ids.push(source.id);
  }
  const before = http.length;
  for (const ageMonths of [60, 73]) {
    const result = await admin('/search', {
      ageMonths,
      question: questions[0][0],
      sourceId: ids[0],
    });
    assert.equal(
      result.reason,
      ageMonths === 60 ? 'AGE_MISMATCH' : 'AGE_OUT_OF_SCOPE',
    );
    results.push({ ageMonths, reason: result.reason });
  }
  assert.equal(http.length, before);
  if (claims) {
    for (const [question, expected] of questions) {
      scores = [];
      provided = [];
      modelText = '';
      generationComplete = false;
      const start = http.length;
      const conversation = await fx.conversation(30);
      const response = await fx.call(
        'POST',
        '/api/conversations/' + conversation + '/runs',
        fx.request(question),
      );
      assert.equal(response.statusCode, 200);
      const events = readFrames(response.body);
      const end = events.at(-1);
      assert.ok(end?.type === 'run.ended');
      const text = events
        .flatMap((e) => (e.type === 'answer.delta' ? [e.delta] : []))
        .join('');
      const citations = events.flatMap((e) =>
        e.type === 'answer.citation' ? [e.citation] : [],
      );
      const view = (await fx.call('GET', '/api/runs/' + end.runId)).json();
      const { rows } = await fx.pool.query(
        'select input_tokens, output_tokens, result is not null stored, exists(select 1 from run_knowledge k where k.run_id=r.id) bound from runs r where id=$1',
        [end.runId],
      );
      const final = events.some((e) => e.type === 'answer.final');
      const retract = events.some((e) => e.type === 'answer.retract');
      const saveAllowed = view.result?.saveAllowed ?? false;
      results.push({
        question,
        expected,
        scores,
        provided,
        ...(coverage ? { modelText, generationComplete } : {}),
        text,
        citations: citations.map(({ referenceId, ...rest }) => ({
          ...rest,
          source: chunks.indexOf(referenceId),
        })),
        localCheck:
          provided.length && text
            ? supportedDetails(
                text,
                citations,
                provided.map((i) => ({ id: chunks[i]!, text: corpus[i]![1] })),
              )
            : null,
        status: end.status,
        reason: end.reason,
        final,
        retract,
        saveAllowed,
        ...rows[0],
        calls: http.length - start,
      });
      await save();
      if (coverage && final) {
        const result = events.find((e) => e.type === 'answer.final')?.result;
        assert.ok(result?.answerType === 'knowledge-chat');
        assert.equal(result.text, text);
        assert.deepEqual(result.citations, citations);
        assert.equal(view.result.text, text);
        assert.deepEqual(view.result.citations, citations);
      }
      if (end.status === 'rejected') {
        assert.ok(!final && !saveAllowed && !rows[0].stored && !rows[0].bound);
        if (text) assert.ok(retract);
      }
      assert.ok(
        !http.slice(start).some((h) => h.status === 429),
        '上游限额，停止本轮',
      );
      if (http.length >= limit) return;
    }
    if (coverage) return;
  }
  for (const [question, expected] of retry || claims ? [] : probes) {
    const result = await admin('/search', { question, ageMonths: 30 });
    const actual = result.hits.map((r: { id: string }) => chunks.indexOf(r.id));
    results.push({ question, expected, scores, actual });
    await save();
    assert.deepEqual(actual, expected === null ? [] : [expected]);
  }
  const draft = await admin('/features/extract', {
    chunkId: chunks[0],
    topic: samples[0][0],
  });
  results.push({ draft });
  await save();
  if (claims) return;
  const conversation = await fx.conversation(30);
  const response = await fx.call(
    'POST',
    '/api/conversations/' + conversation + '/runs',
    fx.request(probes[0][0]),
  );
  const events = readFrames(response.body);
  const answer = events.find((e) => e.type === 'answer.final')?.result;
  const view = (await fx.call('GET', '/api/runs/' + events[0]!.runId)).json();
  const references = view.references?.map((r: { id: string }) =>
    chunks.indexOf(r.id),
  );
  results.push({
    answer,
    references,
    status: events.at(-1)?.type,
    usage: (
      await fx.pool.query(
        'select input_tokens,output_tokens from runs where id=$1',
        [events[0]!.runId],
      )
    ).rows[0],
  });
  assert.equal(answer?.answerType, 'knowledge-chat');
  assert.deepEqual(references, [0]);
  assert.ok(answer.citations.length > 0);
  // 两份样本均未给出分钟数。仅作本批回归检查，语义仍需逐句复核。
  assert.doesNotMatch(
    answer.text,
    /分钟/u,
    '引用或通用建议包含资料未给出的时长',
  );
});
