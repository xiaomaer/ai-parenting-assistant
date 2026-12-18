import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import {
  conflict,
  hash,
  LibraryError,
  metadata,
  revision,
  type Source,
} from './common.js';
import { decode } from './parse.js';
import { paragraphs, type Block } from './segment.js';
import { maxBytes, pathFor, sourceIdentity } from './storage.js';

export const editSchema = z.strictObject({
  action: z.literal('edit'),
  revision,
  title: metadata.shape.title,
  author: metadata.shape.author,
  origin: metadata.shape.origin,
  topic: metadata.shape.topic,
  purpose: metadata.shape.purpose,
  age: metadata.shape.age,
  ageBasis: metadata.shape.ageBasis,
  text: z.string().optional(),
});

export async function editableText(source: Source) {
  if (!source.snapshot || !['ready', 'internal'].includes(source.status))
    conflict();
  const data = await readFile(pathFor(source.snapshot));
  if (hash(data) !== source.hash) throw new LibraryError(409, '原件校验失败');
  if (['paste', 'txt', 'md'].includes(source.metadata.format))
    return decode(data).replace(/\r\n?/g, '\n');

  const cache = pathFor(source.snapshot + '.v' + source.parser + '.blocks');
  const blocks: Block[] = JSON.parse(await readFile(cache, 'utf8'));
  const lines: string[] = [];
  let previous: string[] = [];
  for (const { path, text } of blocks) {
    let depth = 0;
    while (depth < path.length && previous[depth] === path[depth]) depth++;
    for (; depth < path.length; depth++)
      lines.push('#'.repeat(depth + 1) + ' ' + path[depth]);
    lines.push(text);
    previous = path;
  }
  return lines.join('\n\n').replace(/\r\n?/g, '\n');
}

export function editSource(row: Source, input: z.infer<typeof editSchema>) {
  const { action: _, revision: _revision, text, ...fields } = input;
  const info = metadata.parse({ ...row.metadata, ...fields });
  let snapshot = row.snapshot;
  let digest = row.hash;
  if (text !== undefined) {
    if (
      Buffer.byteLength(text) > maxBytes ||
      /[\u0000-\u0008\ufffd]/u.test(text) ||
      !paragraphs(text).length
    )
      throw new LibraryError(400, '请填写有效正文，最多 20 MB');
    snapshot = randomUUID();
    digest = hash(text);
    info.format = 'paste';
    if (info.review === 'reviewed') {
      info.review = 'pending';
      info.reviewBasis = '';
    }
  }
  if (digest === row.hash && isDeepStrictEqual(info, row.metadata)) {
    throw new LibraryError(400, '资料没有变化，无需重新处理');
  }
  const rebuild = text !== undefined || info.title !== row.metadata.title;
  return {
    snapshot,
    hash: digest,
    metadata: info,
    identity: sourceIdentity(
      info.format === 'url' ? null : digest,
      info,
      row.provider,
    ),
    parser: row.parser + Number(rebuild),
    count: rebuild ? 0 : row.count,
  };
}
