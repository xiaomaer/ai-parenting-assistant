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

test('公开文章替身逐跳复核解析与连接，保留最终位置', async (t) => {
  const dns = (await import('node:dns/promises')).default;
  const https = (await import('node:https')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  const visited: string[] = [];
  const address = '93.184.216.34';
  t.mock.method(dns, 'lookup', async (host: string) => [
    { address: host === 'private.invalid' ? '127.0.0.1' : address, family: 4 },
  ]);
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
                : 'https://article.invalid/end',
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
    const page = await article('https://start.invalid/start');
    assert.equal(page.url, 'https://article.invalid/end');
    assert.equal(
      (await parse(page.data, 'url'))[0]?.text,
      '先告诉孩子下一步。',
    );
    await assert.rejects(article('https://start.invalid/blocked'), /LINK/);
    await assert.rejects(article('https://start.invalid/changed'), /LINK/);
    assert.deepEqual(visited, [
      'start.invalid',
      'article.invalid',
      'start.invalid',
      'start.invalid',
    ]);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
