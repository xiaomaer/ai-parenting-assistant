import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import type { SourceInput } from '@parenting/contracts';
import { paragraphs, type Block } from './segment.js';

export function decode(data: Buffer) {
  const bom = data.length > 1 ? data.readUInt16BE(0) : 0;
  let text: string;
  try {
    text = new TextDecoder(
      bom === 0xfffe ? 'utf-16le' : bom === 0xfeff ? 'utf-16be' : 'utf8',
      { fatal: true },
    ).decode(data);
  } catch {
    text = new TextDecoder('gb18030', { fatal: true }).decode(data);
  }
  if (/[\u0000-\u0008\ufffd]/u.test(text)) throw Error('ENCODING');
  return text;
}

async function pdf(data: Buffer, progress: (n: number, total: number) => void) {
  const { createCanvas } = await import('@napi-rs/canvas');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(data),
    useSystemFonts: true,
    maxImageSize: 16000000,
  });
  const doc = await task.promise;
  if (doc.numPages > 500) throw Error('LIMIT');
  const blocks: Block[] = [];
  let worker: import('tesseract.js').Worker | undefined;
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const { items } = await page.getTextContent();
      const boxes: number[][] = [];
      const rows: string[] = [];
      let previous: number[] | undefined,
        reason = '';
      for (const item of items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const box = [
          item.transform[4] as number,
          item.transform[5] as number,
          item.width,
          item.height,
        ];
        if (previous && Math.abs(previous[1]! - box[1]!) < 3) {
          if (box[0]! - previous[0]! - previous[2]! > 60)
            reason = '多栏或表格需核对阅读顺序';
          rows[rows.length - 1] += item.str;
        } else {
          if (previous && box[1]! > previous[1]! + 30)
            reason = '阅读顺序需核对';
          rows.push(item.str);
        }
        boxes.push(box);
        previous = box;
      }
      let text = rows.join('\n').trim();
      if (!text) {
        const viewport = page.getViewport({ scale: 2 });
        if (viewport.width * viewport.height > 16000000) throw Error('LIMIT');
        const canvas = createCanvas(
          Math.ceil(viewport.width),
          Math.ceil(viewport.height),
        );
        await page.render({
          canvas: canvas as never,
          canvasContext: canvas.getContext('2d') as never,
          viewport,
        }).promise;
        const { createWorker, OEM, PSM } = await import('tesseract.js');
        const lang = createRequire(import.meta.url)(
          '@tesseract.js-data/chi_sim',
        );
        worker ??= await createWorker('chi_sim', OEM.LSTM_ONLY, {
          langPath: lang.langPath + '_best_int',
          gzip: true,
          cacheMethod: 'none',
        });
        const buffer = canvas.toBuffer('image/png');
        await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
        let result = await worker.recognize(buffer);
        if (result.data.confidence < 80 || !result.data.text.trim()) {
          await worker.setParameters({
            tessedit_pageseg_mode: PSM.SPARSE_TEXT,
          });
          const retry = await worker.recognize(buffer);
          if (retry.data.confidence > result.data.confidence) result = retry;
          reason = '扫描版面不确定，需核查原页';
        }
        text = result.data.text
          .trim()
          .replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu, '');
        if (result.data.confidence < 80 || !text)
          reason = '扫描识别不确定，需核查原页';
      }
      blocks.push({
        text: text || '（此页未识别到正文）',
        path: [],
        locator: {
          page: i,
          label: '第 ' + i + ' 页',
          start: 0,
          end: Array.from(text).length,
          boxes,
        },
        reason,
      });
      page.cleanup();
      progress(i, doc.numPages);
    }
  } finally {
    await worker?.terminate();
    await task.destroy();
  }
  const repeated = new Map<string, number>();
  for (const b of blocks) {
    const lines = b.text.split('\n');
    if (lines.length > 2)
      for (const line of [lines[0]!, lines.at(-1)!])
        repeated.set(line, (repeated.get(line) ?? 0) + 1);
  }
  for (const b of blocks) {
    b.text = b.text
      .split('\n')
      .filter(
        (line, i, a) =>
          !(
            (!i || i === a.length - 1) &&
            line.length < 60 &&
            (repeated.get(line) ?? 0) >= Math.max(3, blocks.length / 2)
          ),
      )
      .join('\n');
    if (b.locator.page! < blocks.length && !/[。！？.!?]$/u.test(b.text)) {
      b.reason ||= '跨页内容需核查';
      blocks[b.locator.page!]!.reason ||= '跨页内容需核查';
    }
  }
  return blocks;
}

async function html(markup: string, docx = false) {
  const { JSDOM } = await import('jsdom');
  const { Readability } = await import('@mozilla/readability');
  const doc = new JSDOM(markup).window.document;
  doc
    .querySelectorAll(
      'script,style,nav,aside,header,footer,iframe,noscript,form,template,[hidden],.ad,.ads',
    )
    .forEach((el) => el.remove());
  if (!docx) {
    const article = new Readability(doc.cloneNode(true) as Document, {
      charThreshold: 80,
    }).parse();
    if (article?.content) doc.body.innerHTML = article.content;
  }
  const blocks: Block[] = [],
    path: string[] = [];
  const root = doc.querySelector('article,main') ?? doc.body;
  for (const el of root.querySelectorAll(
    'h1,h2,h3,h4,h5,h6,p,li,tr,pre,blockquote',
  )) {
    const text = el.textContent?.trim() ?? '';
    if (!text || el.parentElement?.closest('tr,li,blockquote')) continue;
    if (/^H\d$/.test(el.tagName)) {
      path.length = Number(el.tagName[1]) - 1;
      path.push(text);
      continue;
    }
    const table = el.tagName === 'TR';
    const row = table
      ? [...el.children].map((cell) => cell.textContent).join(' | ')
      : text;
    const heading = table
      ? el.closest('table')?.querySelector('tr:has(th)')
      : null;
    if (heading === el) continue;
    const value =
      (heading
        ? [...heading.children].map((cell) => cell.textContent).join(' | ') +
          '\n'
        : '') + row;
    const label =
      (el.id.startsWith('footnote')
        ? '脚注'
        : table
          ? '表格行'
          : docx
            ? '段落'
            : '正文块') +
      ' ' +
      (blocks.length + 1);
    blocks.push({
      text: value,
      path: path.filter(Boolean),
      locator: { label, start: 0, end: Array.from(value).length },
      ...(table && !heading ? { reason: '表头需核对' } : {}),
    });
  }
  if (!blocks.length && root.textContent?.trim() && !doc.querySelector('table'))
    return paragraphs(root.textContent);
  return blocks;
}

async function word(data: Buffer) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(data);
  let size = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    size += (entry as unknown as { _data: { uncompressedSize: number } })._data
      .uncompressedSize;
    if (!Number.isFinite(size) || size > 50000000) throw Error('LIMIT');
  }
  const xml = await zip.file('word/document.xml')?.async('text');
  if (!xml || /<w:(ins|del|moveFrom|moveTo)\b/u.test(xml))
    throw Error('REVISION');
  const { default: mammoth } = await import('mammoth');
  const result = await mammoth.convertToHtml(
    { buffer: data },
    { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) },
  );
  return html(result.value, true);
}

async function markdown(text: string) {
  const { unified } = await import('unified');
  const { default: parse } = await import('remark-parse');
  const { default: gfm } = await import('remark-gfm');
  const tree = unified().use(parse).use(gfm).parse(text);
  const path: string[] = [],
    blocks: Block[] = [];
  for (const node of tree.children) {
    if (
      !node.position ||
      ['html', 'definition', 'thematicBreak'].includes(node.type)
    )
      continue;
    const { start, end } = node.position;
    const value = text
      .slice(start.offset, end.offset)
      .replace(/<[^>]*>/gu, '')
      .trim();
    if (node.type === 'heading') {
      path.length = node.depth - 1;
      path.push(value.replace(/^#+\s*/u, ''));
      continue;
    }
    blocks.push({
      path: path.filter(Boolean),
      text: value,
      locator: {
        label: '第 ' + start.line + '–' + end.line + ' 行',
        start: start.offset!,
        end: end.offset!,
      },
    });
  }
  return blocks;
}

export async function parse(
  data: Buffer,
  format: SourceInput['format'],
  progress = (_n: number, _total: number) => {},
) {
  if (format === 'pdf') return pdf(data, progress);
  if (format === 'docx') return word(data);
  const text = decode(data);
  if (format === 'md') return markdown(text);
  if (format === 'html' || format === 'url') return html(text);
  return paragraphs(text);
}

export async function parseFile(
  file: string,
  format: SourceInput['format'],
  progress: (n: number, total: number) => Promise<void>,
) {
  if (['paste', 'txt'].includes(format))
    return parse(await readFile(file), format);
  return new Promise<Block[]>((resolve, reject) => {
    const dev = import.meta.url.endsWith('.ts');
    const child = fork(
      new URL(dev ? './parser-child.ts' : './parser-child.js', import.meta.url),
      [file, format],
      {
        execArgv: [
          '--max-old-space-size=384',
          ...(dev ? ['--import', 'tsx'] : []),
        ],
        env: { PATH: process.env.PATH },
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        timeout: 300000,
      },
    );
    child.on(
      'message',
      (message: {
        blocks?: Block[];
        error?: string;
        n: number;
        total: number;
      }) => {
        if (message.blocks) resolve(message.blocks);
        else if (message.error) reject(Error(message.error));
        else void progress(message.n, message.total).catch(() => child.kill());
      },
    );
    child.once('error', reject);
    child.once('exit', () => reject(Error('PARSE')));
  });
}
