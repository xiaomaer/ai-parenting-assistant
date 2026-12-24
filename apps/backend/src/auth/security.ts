import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError } from '@parenting/contracts';

export function checkWriteOrigin(
  request: FastifyRequest,
  reply: FastifyReply,
  trustedOrigins: string[],
) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
  if (
    !request.headers.origin ||
    !(trustedOrigins.length
      ? trustedOrigins.includes(request.headers.origin)
      : request.headers.host &&
        request.headers.origin === `https://${request.headers.host}`) ||
    request.headers['sec-fetch-site'] === 'cross-site'
  ) {
    return reply.code(403).send({
      code: 'FORBIDDEN',
      message: '请求来源未获允许，请刷新页面后重试',
    } satisfies ApiError);
  }
}

export function checkBusinessCsrf(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
  if (
    request.headers['x-csrf-protection'] !== '1' ||
    (request.headers['content-type']?.split(';')[0]?.trim() !==
      'application/json' &&
      !(
        request.method === 'POST' &&
        request.routeOptions.url === '/api/admin/knowledge/sources' &&
        request.headers['content-type']?.startsWith('multipart/form-data;')
      ))
  ) {
    return reply.code(403).send({
      code: 'FORBIDDEN',
      message: '请求校验失败，请刷新页面后重试',
    } satisfies ApiError);
  }
}
