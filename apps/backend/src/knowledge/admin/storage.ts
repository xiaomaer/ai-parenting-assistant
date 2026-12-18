import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  rename,
  readFile,
  unlink,
  writeFile,
  readdir,
  stat,
} from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { get as http } from 'node:http';
import { get as https } from 'node:https';
import ipaddr from 'ipaddr.js';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { eq, or, and } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { kbSources as sources } from '../../db/schema.js';
import type { KnowledgeServices } from '../clients.js';
import { decode } from './parse.js';
import {
  hash,
  metadata,
  provider,
  LibraryError,
  conflict,
  summary,
} from './common.js';

export const maxBytes = 20 * 1024 * 1024;

export const root = () =>
  process.env.KNOWLEDGE_STORAGE_DIR ||
  fileURLToPath(
    new URL('../../../../../private-data/library/', import.meta.url),
  );

export const pathFor = (name: string) => join(root(), name);

export async function cleanup() {
  await mkdir(root(), { recursive: true, mode: 0o700 });
  for (const name of await readdir(root())) {
    if (
      name.endsWith('.part') &&
      (await stat(pathFor(name))).mtimeMs < Date.now() - 3600000
    )
      await unlink(pathFor(name));
  }
}

function safeURL(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LibraryError(400, '请输入公开文章链接');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port
  )
    throw new LibraryError(400, '仅支持无凭据的公开网页');
  return url;
}

const dnsName = z
  .string()
  .toLowerCase()
  .transform((name) => name.replace(/\.$/, ''));
const dnsReply = z.object({
  Status: z.literal(0),
  TC: z.literal(false),
  Question: z.tuple([z.object({ name: dnsName, type: z.literal(1) })]),
  Answer: z.array(
    z.discriminatedUnion('type', [
      z.object({ name: dnsName, type: z.literal(5), data: dnsName }),
      z.object({ name: dnsName, type: z.literal(1), data: z.ipv4() }),
    ]),
  ),
});

async function articleAddresses(host: string, signal: AbortSignal) {
  const local = await lookup(host, { all: true });
  const name = host.replace(/\.$/, '');
  if (
    process.env.KNOWLEDGE_ARTICLE_FAKE_IP_DOH !== 'true' ||
    !local.length ||
    !local.every(({ address }) => address.startsWith('198.18.')) ||
    isIP(name) ||
    !name.includes('.') ||
    !z.hostname().safeParse(name).success ||
    /\.(?:localhost|local|lan|internal|home|invalid|test|onion|arpa)$/i.test(
      name,
    )
  )
    return local;

  // 仅发送域名。文章连接仍由调用方逐跳核验并固定公网地址。
  const url = new URL(
    'https://dns.google/resolve?type=A&edns_client_subnet=0.0.0.0/0',
  );
  url.searchParams.set('name', name);

  const query = () => fetch(url, { signal, redirect: 'error' });

  const response = await query().catch((error: unknown) => {
    const cause = error instanceof TypeError ? error.cause : undefined;
    if ((cause as NodeJS.ErrnoException | undefined)?.code !== 'ECONNRESET')
      throw error;
    signal.throwIfAborted();
    return query();
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error('LINK');
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 65536) throw Error('LINK');
    chunks.push(chunk);
  }
  const reply = dnsReply.parse(
    JSON.parse(Buffer.concat(chunks).toString('utf8')),
  );
  if (reply.Question[0].name !== name) throw Error('LINK');
  let target = name;
  const addresses = [];
  for (const record of reply.Answer) {
    if (record.name !== target) throw Error('LINK');
    if (record.type === 5) {
      if (addresses.length) throw Error('LINK');
      target = record.data;
    } else addresses.push({ address: record.data, family: 4 });
  }
  return addresses;
}

export async function article(value: string) {
  const signal = AbortSignal.timeout(18000);
  let url = safeURL(value);
  for (let n = 0; n < 5; n++) {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = await articleAddresses(host, signal);
    if (
      !addresses.length ||
      addresses.some(
        ({ address }) => ipaddr.process(address).range() !== 'unicast',
      )
    )
      throw Error('LINK');
    const { address, family } = addresses[0]!;
    const response = await new Promise<import('node:http').IncomingMessage>(
      (resolve, reject) => {
        const get = url.protocol === 'https:' ? https : http;
        get(
          url,
          {
            agent: false,
            signal,
            family,
            lookup: (_host, _options, cb) => cb(null, address, family),
            headers: { accept: 'text/html' },
          },
          (res) => {
            if (
              !res.socket.remoteAddress ||
              ipaddr.process(res.socket.remoteAddress).toString() !==
                ipaddr.process(address).toString()
            ) {
              res.destroy();
              reject(Error('LINK'));
            } else resolve(res);
          },
        ).once('error', reject);
      },
    );
    if (
      [301, 302, 303, 307, 308].includes(response.statusCode!) &&
      response.headers.location
    ) {
      response.destroy();
      url = safeURL(new URL(response.headers.location, url).href);
      continue;
    }
    if (
      response.statusCode !== 200 ||
      !/^text\/html\b/i.test(response.headers['content-type'] ?? '')
    ) {
      response.destroy();
      throw Error('LINK');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > 5000000) throw Error('LIMIT');
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    if (/type\s*=\s*["']?password/i.test(data.toString())) throw Error('LINK');
    return { data, url: url.href, at: new Date().toISOString() };
  }
  throw Error('LINK');
}

function validate(format: string, data: Buffer) {
  const prefix = data.subarray(0, 8).toString('latin1');

  const bad = () => {
    throw new LibraryError(415, '文件格式不符，请检查原件或转存为 UTF-8 文本');
  };

  if (format === 'pdf') {
    if (!prefix.startsWith('%PDF-')) bad();
    return;
  }
  if (format === 'docx') {
    if (!prefix.startsWith('PK\x03\x04') || !data.includes('word/document.xml'))
      bad();
    return;
  }
  if (
    !['md', 'txt', 'html'].includes(format) ||
    prefix.startsWith('%PDF-') ||
    prefix.startsWith('PK\x03\x04')
  )
    bad();
  try {
    const text = decode(data);
    if (
      !text.trim() ||
      (format === 'html' && !/<(?:html|p|article|main|body|div)\b/i.test(text))
    )
      bad();
  } catch {
    bad();
  }
}

export function sourceIdentity(
  digest: string | null,
  info: z.infer<typeof metadata>,
  fingerprint: string,
) {
  const { requestKey: _, ...rights } = info;
  return hash(JSON.stringify([digest, rights, fingerprint]));
}

export async function accept(
  db: Database,
  k: KnowledgeServices | null,
  r: FastifyRequest,
) {
  await mkdir(root(), { recursive: true, mode: 0o700 });
  const id = randomUUID(),
    name = randomUUID(),
    file = pathFor(name);
  let keep = false,
    created = false;
  try {
    let info: z.infer<typeof metadata>,
      digest: string | null = null;
    if (r.isMultipart()) {
      let raw: unknown;
      for await (const part of r.parts()) {
        if (
          part.type === 'field' &&
          part.fieldname === 'metadata' &&
          typeof part.value === 'string'
        ) {
          try {
            raw = JSON.parse(part.value);
          } catch {
            throw new LibraryError(400, '请检查资料信息');
          }
        } else if (
          part.type === 'file' &&
          part.fieldname === 'file' &&
          !created
        ) {
          const h = createHash('sha256');
          created = true;
          part.file.on('data', (chunk) => h.update(chunk));
          await pipeline(
            part.file,
            createWriteStream(file + '.part', { flags: 'wx', mode: 0o600 }),
          );
          if (part.file.truncated)
            throw new LibraryError(413, '文件超过 20 MB');
          await rename(file + '.part', file);
          digest = h.digest('hex');
        } else throw new LibraryError(400, '每次请求仅接收一份资料');
      }
      info = metadata.parse(raw);
      if (!digest) throw new LibraryError(400, '缺少文件');
      validate(info.format, await readFile(file));
    } else {
      const input = z
        .strictObject({ metadata, text: z.string().max(500000).optional() })
        .parse(r.body);
      info = input.metadata;
      if (
        info.format === 'paste' &&
        input.text?.trim() &&
        !input.text.includes('\0')
      ) {
        digest = hash(input.text);
        await writeFile(file, input.text, { flag: 'wx', mode: 0o600 });
        created = true;
      } else if (info.format === 'url' && !input.text) safeURL(info.origin);
      else throw new LibraryError(415, '请提交正文、链接或支持的文件');
    }
    const { requestKey } = info;
    const account = r.accountId;
    const fingerprint = provider(k);
    const identity = sourceIdentity(digest, info, fingerprint);
    const [added] = await db
      .insert(sources)
      .values({
        id,
        metadata: info,
        provider: fingerprint,
        identity,
        requestKey,
        account,
        snapshot: created ? name : null,
        hash: digest,
      })
      .onConflictDoNothing()
      .returning();
    if (added) {
      keep = true;
      return { ...summary(added), duplicate: false };
    }
    const rows = await db
      .select()
      .from(sources)
      .where(
        or(
          eq(sources.identity, identity),
          and(eq(sources.account, account), eq(sources.requestKey, requestKey)),
        ),
      );
    if (rows.length !== 1 || rows[0]!.identity !== identity) conflict();
    return { ...summary(rows[0]!), duplicate: true };
  } finally {
    if (created && !keep) {
      await unlink(file).catch(() => undefined);
      await unlink(file + '.part').catch(() => undefined);
    }
  }
}
