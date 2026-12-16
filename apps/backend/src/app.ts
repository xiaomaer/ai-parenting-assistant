import Fastify, {
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import {
  healthResponseSchema,
  type ApiError,
  type HealthResponse,
} from '@parenting/contracts';
import { registerIdentity, type IdentityServices } from './auth/routes.js';
import {
  isFrontendPage,
  registerFrontendAssets,
  type Frontend,
} from './frontend.js';

export const serverLogger = {
  serializers: {
    req(request: FastifyRequest) {
      const version = request.headers['accept-version']?.toString();
      const remotePort = request.socket?.remotePort;
      return {
        method: request.method,
        url: request.url.replace(/\?.*/s, ''),
        host: request.host,
        remoteAddress: request.ip,
        ...(version !== undefined && { version }),
        ...(remotePort !== undefined && { remotePort }),
      };
    },
  },
  redact: [
    'req.headers.cookie',
    'req.headers.authorization',
    'res.headers.set-cookie',
  ],
};

export function buildApp(
  options: FastifyServerOptions = {},
  identity?: IdentityServices,
  runtime: { frontend?: Frontend; ready?: () => Promise<boolean> } = {},
) {
  const app = Fastify({
    ...options,
    ajv: { customOptions: { removeAdditional: false } },
  });

  if (identity) registerIdentity(app, identity);

  app.get<{ Reply: HealthResponse }>(
    '/api/health/live',
    {
      schema: { response: { 200: healthResponseSchema } },
    },
    async () => ({ status: 'ok' }),
  );

  const { frontend, ready } = runtime;
  if (frontend) registerFrontendAssets(app, frontend);
  if (ready)
    app.get('/api/health/ready', async (_request, reply) => {
      const available = await ready();
      return reply
        .code(available ? 200 : 503)
        .header('Cache-Control', 'no-store')
        .send({ status: available ? 'ready' : 'unavailable' });
    });

  app.setNotFoundHandler(async (request, reply) => {
    if (frontend && isFrontendPage(request))
      return reply
        .type('text/html; charset=utf-8')
        .header('Cache-Control', 'no-cache')
        .send(frontend.index);
    return reply
      .code(404)
      .send({ code: 'NOT_FOUND', message: '接口不存在' } satisfies ApiError);
  });

  app.setErrorHandler((error, request, reply) => {
    const status =
      error instanceof Error &&
      'statusCode' in error &&
      typeof error.statusCode === 'number'
        ? error.statusCode
        : 500;
    if (status >= 400 && status < 500) {
      if (status === 401)
        return reply.code(401).send({
          code: 'UNAUTHORIZED',
          message: '请先登录后继续',
        } satisfies ApiError);
      return reply.code(status).send({
        code: 'BAD_REQUEST',
        message: '请求格式不正确',
      } satisfies ApiError);
    }
    request.log.error({ requestId: request.id }, '请求处理失败');
    return reply.code(500).send({
      code: 'INTERNAL_ERROR',
      message: '服务暂时不可用',
    } satisfies ApiError);
  });

  return app;
}
