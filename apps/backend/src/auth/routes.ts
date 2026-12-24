import { registerActionRoutes } from '../action-cards/routes.js';
import type { FastifyInstance } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import {
  accountUserSchema,
  authConfigResponseSchema,
  profileInputSchema,
  profileSchema,
  PASSWORD_REQUIREMENTS,
  type ApiError,
  type ProfileInput,
} from '@parenting/contracts';
import type { Auth } from './auth.js';
import type { AuthConfig } from '../config.js';
import type { Database } from '../db/client.js';
import { checkBusinessCsrf, checkWriteOrigin } from './security.js';
import { profileRepository } from '../profiles/repository.js';
import { registerContextRoutes } from '../children/routes.js';
import { registerDiscoveryRoutes } from '../discover/routes.js';
import { registerMemoryRoutes } from '../memories/routes.js';
import { accountDeletionRoutes } from '../data-deletions/account-routes.js';
import type { AccountRecoveryJournal } from '../data-deletions/recovery-journal.js';
import { registerDataDeletionRoutes } from '../data-deletions/routes.js';
import { registerRunRoutes, type ModelServices } from '../runs/routes.js';
import {
  registerKnowledgeAdmin,
  type KnowledgeAdminServices,
} from '../knowledge/admin/routes.js';

export type IdentityServices = {
  auth: Auth;
  config: AuthConfig;
  db: Database;
  models?: ModelServices;
  knowledgeAdmin?: KnowledgeAdminServices;
  accountRecovery?: AccountRecoveryJournal;
};

const authPaths = new Set([
  '/get-session',
  '/sign-up/email',
  '/sign-in/email',
  '/sign-out',
  '/list-sessions',
  '/revoke-session',
  '/revoke-other-sessions',
  '/revoke-sessions',
]);
const authMessages: Record<string, string> = {
  INVALID_PASSWORD_FORMAT: PASSWORD_REQUIREMENTS,
  USER_ALREADY_EXISTS: '该邮箱已注册，请直接登录',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: '该邮箱已注册，请直接登录',
  INVALID_EMAIL: '请输入有效的邮箱地址',
  PASSWORD_TOO_SHORT: '密码至少需要 8 个字符',
  PASSWORD_TOO_LONG: '密码不能超过 128 个字符',
  INVALID_EMAIL_OR_PASSWORD: '邮箱或密码不正确',
};

export function registerIdentity(
  app: FastifyInstance,
  {
    auth,
    config,
    db,
    models,
    knowledgeAdmin,
    accountRecovery,
  }: IdentityServices,
) {
  app.register(async (scope) => {
    scope.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return checkWriteOrigin(request, reply, config.trustedOrigins);
    });

    scope.get(
      '/api/auth-config',
      { schema: { response: { 200: authConfigResponseSchema } } },
      async () => ({ allowRegistration: config.allowRegistration }),
    );

    scope.route({
      method: ['GET', 'POST'],
      url: '/api/auth/*',
      handler: async (request, reply) => {
        const path = request.url.split('?')[0]!.slice('/api/auth'.length);
        if (!authPaths.has(path))
          return reply
            .code(404)
            .send({ code: 'NOT_FOUND', message: '接口不存在' });
        if (path === '/sign-up/email' && !config.allowRegistration) {
          return reply.code(403).send({
            code: 'REGISTRATION_CLOSED',
            message: '当前环境暂未开放注册，请联系维护者',
          } satisfies ApiError);
        }
        const headers = fromNodeHeaders(request.headers);
        // 覆盖客户端同名头，仅由 Fastify 的连接地址提供限流依据。
        headers.set('x-parenting-client-ip', request.ip);
        const response = await auth.handler(
          new Request(
            `${config.baseURL || `https://${request.headers.host}`}${request.url}`,
            {
              method: request.method,
              headers,
              ...(request.body === undefined
                ? {}
                : { body: JSON.stringify(request.body) }),
            },
          ),
        );
        const cookies = response.headers.getSetCookie();
        if (cookies.length) reply.header('Set-Cookie', cookies);
        reply.code(response.status);
        if (!response.ok) {
          const body: unknown = await response.json().catch(() => null);
          const code =
            body &&
            typeof body === 'object' &&
            'code' in body &&
            typeof body.code === 'string'
              ? body.code
              : '';
          return reply.send({
            code:
              response.status === 429
                ? 'RATE_LIMITED'
                : response.status >= 500
                  ? 'INTERNAL_ERROR'
                  : 'AUTH_FAILED',
            message:
              response.status === 429
                ? '操作过于频繁，请稍后重试'
                : response.status >= 500
                  ? '服务暂时不可用'
                  : (authMessages[code] ?? '认证请求未成功，请检查输入后重试'),
          } satisfies ApiError);
        }
        reply.type('application/json');
        return reply.send(await response.text());
      },
    });

    const accountDeletion = accountDeletionRoutes(
      db,
      auth,
      config.secret,
      accountRecovery,
    );
    accountDeletion.registerReceipt(scope);

    scope.register(async (privateApi) => {
      privateApi.decorateRequest('accountId', '');
      privateApi.decorateRequest('loginSessionId', '');
      privateApi.addHook('onRequest', async (request, reply) => {
        const session = await auth.api.getSession({
          headers: fromNodeHeaders(request.headers),
          query: { disableCookieCache: true },
        });
        if (!session)
          return reply.code(401).send({
            code: 'UNAUTHORIZED',
            message: '请先登录后继续',
          } satisfies ApiError);
        request.accountId = session.user.id;
        request.loginSessionId = session.session.id;
        return checkBusinessCsrf(request, reply);
      });

      privateApi.get(
        '/api/me',
        { schema: { response: { 200: accountUserSchema } } },
        async (request) => {
          const session = await auth.api.getSession({
            headers: fromNodeHeaders(request.headers),
            query: { disableCookieCache: true },
          });
          if (!session) throw Object.assign(new Error(), { statusCode: 401 });
          return {
            id: session.user.id,
            name: session.user.name,
            email: session.user.email,
          };
        },
      );

      const repository = profileRepository(db);
      registerContextRoutes(privateApi, db);
      registerActionRoutes(privateApi, db);
      registerMemoryRoutes(privateApi, db);
      registerDiscoveryRoutes(privateApi, db);
      registerDataDeletionRoutes(
        privateApi,
        db,
        config.secret,
        accountRecovery,
      );
      accountDeletion.registerPrivate(privateApi);
      registerRunRoutes(privateApi, db, models);
      registerKnowledgeAdmin(privateApi, db, knowledgeAdmin, accountRecovery);
      const idSchema = {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string', format: 'uuid' } },
      };
      privateApi.get(
        '/api/profiles',
        {
          schema: {
            response: { 200: { type: 'array', items: profileSchema } },
          },
        },
        (request) => repository.list(request.accountId),
      );
      privateApi.post<{ Body: ProfileInput }>(
        '/api/profiles',
        {
          schema: {
            body: profileInputSchema,
            response: { 201: profileSchema },
          },
        },
        async (request, reply) => {
          return reply
            .code(201)
            .send(
              await repository.create(
                request.accountId,
                request.body.displayName.trim(),
              ),
            );
        },
      );
      privateApi.get<{ Params: { id: string } }>(
        '/api/profiles/:id',
        { schema: { params: idSchema, response: { 200: profileSchema } } },
        async (request, reply) => {
          const profile = await repository.get(
            request.accountId,
            request.params.id,
          );
          return (
            profile ??
            reply.code(404).send({
              code: 'NOT_FOUND',
              message: '接口不存在',
            } satisfies ApiError)
          );
        },
      );
      privateApi.patch<{ Params: { id: string }; Body: ProfileInput }>(
        '/api/profiles/:id',
        {
          schema: {
            params: idSchema,
            body: profileInputSchema,
            response: { 200: profileSchema },
          },
        },
        async (request, reply) => {
          if (await repository.hasAge(request.accountId, request.params.id))
            return reply.code(409).send({
              code: 'CONFLICT',
              message: '请通过孩子档案页面重新加载后编辑',
            } satisfies ApiError);
          const profile = await repository.update(
            request.accountId,
            request.params.id,
            request.body.displayName.trim(),
          );
          return (
            profile ??
            reply.code(404).send({
              code: 'NOT_FOUND',
              message: '接口不存在',
            } satisfies ApiError)
          );
        },
      );
    });
  });
}

declare module 'fastify' {
  interface FastifyRequest {
    accountId: string;
    loginSessionId: string;
  }
}
