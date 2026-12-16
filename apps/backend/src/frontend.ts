import { createReadStream } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { extname, isAbsolute, join } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';

const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
]);

export async function loadFrontend(directory: string) {
  if (!isAbsolute(directory))
    throw new Error('FRONTEND_DIST_DIR 必须是绝对路径');
  try {
    const assetsDirectory = join(directory, 'assets');
    const [index, files] = await Promise.all([
      readFile(join(directory, 'index.html')),
      readdir(assetsDirectory, { withFileTypes: true }),
    ]);
    const assets = new Set(
      files
        .filter((file) => file.isFile() && !file.name.startsWith('.'))
        .map((file) => file.name),
    );
    return { index, assetsDirectory, assets };
  } catch {
    throw new Error('无法读取前端编译产物，请检查镜像内的目录');
  }
}

export type Frontend = Awaited<ReturnType<typeof loadFrontend>>;

export function registerFrontendAssets(
  app: FastifyInstance,
  frontend: Frontend,
) {
  app.get<{ Params: { filename: string } }>(
    '/assets/:filename',
    async (request, reply) => {
      const { filename } = request.params;
      const type = contentTypes.get(extname(filename));
      if (!type || !frontend.assets.has(filename)) return reply.callNotFound();
      const hashed = /-[\w-]{8,}\.[^.]+$/.test(filename);
      return reply
        .type(type)
        .header(
          'Cache-Control',
          hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
        )
        .send(createReadStream(join(frontend.assetsDirectory, filename)));
    },
  );
}

export function isFrontendPage(request: FastifyRequest) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  try {
    const path = decodeURIComponent(request.url.split('?', 1)[0] ?? '');
    const pageName = path.split('/').at(-1);
    return (
      /^\/(?!\/)/.test(path) &&
      !/^\/(api|assets)(?:\/|$)/i.test(path) &&
      !pageName?.includes('.')
    );
  } catch {
    return false;
  }
}
