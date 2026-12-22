import { Readable } from 'node:stream';
import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { parse } from '../src/knowledge/admin/parse.js';
import { paragraphs, segment } from '../src/knowledge/admin/segment.js';
import { article } from '../src/knowledge/admin/storage.js';
import type { SourceInput } from '@parenting/contracts';

const metadata: SourceInput = {
  requestKey: 'fixture',
  format: 'paste',
  author: '虚构',
  origin: '虚构',
  title: '游戏',
  topic: '',
  age: null,
  ageBasis: '',
  purpose: 'both',
  storage: true,
  embedding: true,
  generation: true,
  rerank: false,
  review: 'ordinary',
  reviewBasis: '',
};

test('标题适龄逐级收窄，冲突与专业复核隔离，正文不跨章节', () => {
  const text =
    '# 0–3 岁\n24–48 月：收玩具。\n\n48–60 月：不在本章。\n\n# 36–72 月\n发热需要核查。';
  const passages = segment(paragraphs(text), metadata, 'sample', 'hash', false);
  assert.deepEqual(passages[0]?.age, { minMonths: 24, maxMonths: 36 });
  assert.equal(passages[1]?.qa, false);
  assert.match(passages[1]!.reason, /冲突/u);
  assert.match(passages[2]!.reason, /复核/u);
  const split = segment(
    paragraphs('0–72 月：' + '𠮷。'.repeat(1200)),
    metadata,
    'sample',
    'hash',
    false,
  );
  assert.ok(
    split.length > 1 &&
      split.every((p) => Array.from(p.text).length <= 800 && p.qa),
  );
  for (const s of [
    { ...metadata, purpose: 'internal' as const },
    { ...metadata, embedding: false },
    { ...metadata, generation: false },
  ]) {
    assert.equal(
      segment(paragraphs('0–72 月：游戏。'), s, 'sample', 'hash', false)[0]?.qa,
      false,
    );
  }
  assert.equal(
    segment(paragraphs('游戏。'), metadata, 'sample', 'hash', false)[0]
      ?.creative,
    false,
  );
});
test('HTML 和链接快照只取静态正文，Markdown 定位行号，修订冲突不导入', async () => {
  const body = Buffer.from(
    '<nav>菜单</nav><main><h1>游戏</h1><p>不要强迫。</p><script>throw Error()</script></main>',
  );
  for (const fmt of ['html', 'url'] as const) {
    const blocks = await parse(body, fmt);
    assert.deepEqual(
      blocks.map((b) => b.text),
      ['不要强迫。'],
    );
  }
  const blocks = await parse(
    Buffer.from('# 游戏\n\n请先询问。\n\n|条件|动作|\n|---|---|\n|累了|停止|'),
    'md',
  );
  assert.match(blocks[0]!.locator.label, /3/u);
  assert.match(blocks[1]!.text, /条件/u);
  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document><w:ins/></w:document>');
  await assert.rejects(
    parse(await zip.generateAsync({ type: 'nodebuffer' }), 'docx'),
    /REVISION/,
  );
});
test('公开链接拒绝私网、回环、非网页协议和凭据', async () => {
  for (const url of [
    'http://127.0.0.1',
    'http://[::1]',
    'http://10.0.0.1',
    'file:///tmp/test',
    'https://name:pass@example.invalid',
  ])
    await assert.rejects(article(url));
});

test('跳级标题只继承上级范围，同级标题不继承上一节', async () => {
  for (const format of ['paste', 'md'] as const) {
    const blocks = await parse(
      Buffer.from('# 0–48 月\n### 0–6 月\n观察。\n### 24–60 月\n游戏。'),
      format,
    );
    const items = segment(blocks, metadata, 'sample', 'hash', false);
    assert.deepEqual(items[1]?.age, { minMonths: 24, maxMonths: 48 });
    assert.equal(items[1]?.path.length, 2);
  }
});

test('公开文章逐跳核验系统解析、Fake-IP 与实际连接', async (t) => {
  const dns = (await import('node:dns/promises')).default;
  const https = (await import('node:https')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  const visited: string[] = [];
  const address = '93.184.216.34';
  let resolved = [address];
  t.mock.method(dns, 'lookup', async (host: string) =>
    (host === 'private.invalid' ? ['127.0.0.1'] : resolved).map((address) => ({
      address,
      family: 4,
    })),
  );
  const env = process.env;
  process.env = { ...env, KNOWLEDGE_ARTICLE_FAKE_IP_DOH: 'true' };
  const queries: string[] = [];
  let records = [address];
  let failure: Response | undefined;
  let resets = 0;
  const signals: AbortSignal[] = [];
  t.mock.method(globalThis, 'fetch', async (input: URL, init: RequestInit) => {
    const url = new URL(input);
    const name = url.searchParams.get('name');
    assert.equal(url.origin + url.pathname, 'https://dns.google/resolve');
    assert.equal(url.searchParams.get('type'), 'A');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal);
    signals.push(init.signal);
    assert.ok(!url.href.includes('secret'));
    queries.push(name!);
    if (resets > 0) {
      resets--;
      throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    }
    if (failure) return failure;
    return Response.json({
      Status: 0,
      TC: false,
      Question: [{ name: name + '.', type: 1 }],
      Answer: [
        { name: name + '.', type: 5, data: 'cdn.example.org.' },
        ...records.map((data) => ({ name: 'cdn.example.org.', type: 1, data })),
      ],
    });
  });
  t.mock.method(
    https,
    'get',
    (
      url: URL,
      options: {
        lookup: (
          host: string,
          opts: object,
          cb: (e: unknown, ip: string) => void,
        ) => void;
      },
      receive: (response: Readable) => void,
    ) => {
      visited.push(url.hostname);
      options.lookup(url.hostname, {}, (_error: unknown, ip: string) =>
        assert.equal(ip, address),
      );
      const redirect = url.pathname === '/start' || url.pathname === '/blocked';
      const response = Object.assign(
        Readable.from([
          Buffer.from('<nav>导航</nav><main><p>先告诉孩子下一步。</p></main>'),
        ]),
        {
          statusCode: redirect ? 302 : 200,
          headers: {
            location:
              url.pathname === '/blocked'
                ? 'https://private.invalid/'
                : 'https://article.example.org/end',
            'content-type': 'text/html',
          },
          socket: {
            remoteAddress: url.pathname === '/changed' ? '127.0.0.1' : address,
          },
        },
      );
      receive(response);
      return response;
    },
  );
  syncBuiltinESMExports();
  try {
    await t.test('系统公网解析直连，拒绝私网跳转与地址不符', async () => {
      const page = await article('https://start.example.org/start');
      assert.equal(page.url, 'https://article.example.org/end');
      assert.equal(
        (await parse(page.data, 'url'))[0]?.text,
        '先告诉孩子下一步。',
      );
      await assert.rejects(
        article('https://start.example.org/blocked'),
        /LINK/,
      );
      await assert.rejects(
        article('https://start.example.org/changed'),
        /LINK/,
      );
      assert.deepEqual(visited, [
        'start.example.org',
        'article.example.org',
        'start.example.org',
        'start.example.org',
      ]);
      assert.deepEqual(queries, []);
    });
    const start = 'https://start.example.org/start?token=secret';
    await t.test(
      '默认关闭，字面地址、本地名称和混合地址不触发外部解析',
      async () => {
        resolved = ['198.18.0.243'];
        delete process.env.KNOWLEDGE_ARTICLE_FAKE_IP_DOH;
        await assert.rejects(article(start), /LINK/);
        process.env.KNOWLEDGE_ARTICLE_FAKE_IP_DOH = 'true';
        for (const host of [
          '198.18.0.1',
          'localhost',
          'printer.local',
          'intranet',
        ])
          await assert.rejects(article('https://' + host), /LINK/);
        for (const other of ['10.0.0.1', address, '198.19.0.1']) {
          resolved = ['198.18.0.243', other];
          await assert.rejects(article(start), /LINK/);
        }
        assert.deepEqual(queries, []);
      },
    );
    await t.test('虚拟地址逐跳查询域名并固定公网连接', async () => {
      resolved = ['198.18.0.243'];
      assert.equal(
        (await article(start)).url,
        'https://article.example.org/end',
      );
      assert.deepEqual(queries, ['start.example.org', 'article.example.org']);
      await assert.rejects(
        article('https://start.example.org/changed'),
        /LINK/,
      );
    });
    await t.test('DNS 连接重置最多补查一次，沿用原请求时限', async () => {
      resolved = ['198.18.0.243'];
      const direct = 'https://article.example.org/end';
      const before = queries.length;
      resets = 1;
      assert.equal((await article(direct)).url, direct);
      resets = 2;
      await assert.rejects(article(direct), /fetch failed/);
      assert.equal(queries.length - before, 4);
      assert.equal(signals[before], signals[before + 1]);
      assert.equal(signals[before + 2], signals[before + 3]);
    });
    await t.test('加密解析异常、非公网或错误归属均停止抓取', async () => {
      resolved = ['198.18.0.243'];
      resets = 0;
      const before = visited.length;
      for (records of [
        [],
        ['198.18.0.2'],
        ['127.0.0.1'],
        [address, '10.1.2.3'],
        ['invalid'],
      ])
        await assert.rejects(article(start));
      const valid = {
        Status: 0,
        TC: false,
        Question: [{ name: 'start.example.org.', type: 1 }],
        Answer: [{ name: 'start.example.org.', type: 1, data: address }],
      };
      for (failure of [
        Response.json(valid, { status: 503 }),
        Response.json({ ...valid, Status: 2 }),
        Response.json({ ...valid, TC: true }),
        Response.json({
          ...valid,
          Question: [{ name: 'unrelated.example.org.', type: 1 }],
        }),
        Response.json({
          ...valid,
          Answer: [{ name: 'unrelated.example.org.', type: 1, data: address }],
        }),
        new Response(' '.repeat(65537) + JSON.stringify(valid)),
      ])
        await assert.rejects(article(start));
      assert.equal(visited.length, before);
    });
  } finally {
    process.env = env;
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('中文年龄标题限定新片段，冲突不索引且不改正文定位', () => {
  const source = { ...metadata, age: { minMonths: 8, maxMonths: 30 } };
  const text = '# 六至十二个月大\n看图。\n\n三至四岁\n读故事。';
  const [a, b] = segment(paragraphs(text), source, 'sample', 'age', false);
  assert.deepEqual(a!.age, { minMonths: 8, maxMonths: 12 });
  assert.equal(text.slice(a!.locator.start, a!.locator.end), a!.text);
  assert.equal(b!.qa, false);
  assert.equal(b!.creative, false);
  assert.match(b!.reason, /冲突/u);
});

test('年龄起点随章节及长段继承，换节清除，资源数字不收窄年龄', () => {
  const source = { ...metadata, age: { minMonths: 0, maxMonths: 60 } };
  const p = segment(
    paragraphs(
      '# 约两岁开始\n## 互动\n' +
        '一起看图。'.repeat(200) +
        '\n\n## 三至四岁\n看图。\n\n# 资源\n可参考《适合3–4岁阅读》。',
    ),
    source,
    'sample',
    'age',
    false,
  );
  assert.ok(p.length >= 4);
  assert.ok(
    p
      .slice(0, -2)
      .every((x) => x.age?.minMonths === 24 && x.age.maxMonths === 60),
  );
  assert.deepEqual(p.at(-2)?.age, { minMonths: 36, maxMonths: 48 });
  assert.deepEqual(p.at(-1)?.age, source.age);
});

test('相邻纯文本年龄标题独立分块，保留原文定位', () => {
  const text =
    '初生至六个月大\n做手势。\n约两岁开始\n一起看图。\n三至四岁\n续讲故事。';
  const p = segment(
    paragraphs(text),
    { ...metadata, age: { minMonths: 0, maxMonths: 60 } },
    'sample',
    'age',
    false,
  );
  assert.deepEqual(
    p.map((x) => x.age?.minMonths),
    [0, 24, 36],
  );
  for (const x of p)
    assert.equal(text.slice(x.locator.start, x.locator.end), x.text);
});

test('纯文本标题跨段继承，遇资源列表和同级标题时终止', () => {
  const text =
    '约两岁开始\n先示范。\n\n试着提问。\n\n资源列表：\n给0-9岁的资料\n\n两岁半\n看图。';
  const p = segment(
    paragraphs(text),
    { ...metadata, age: { minMonths: 0, maxMonths: 60 } },
    'sample',
    'age',
    false,
  );
  assert.deepEqual(
    p.map((x) => [x.age?.minMonths, x.age?.maxMonths]),
    [
      [24, 60],
      [24, 60],
      [0, 60],
      [30, 30],
    ],
  );
});
