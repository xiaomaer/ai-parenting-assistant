import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  apiErrorSchema,
  accountDeletionConfirmSchema,
  accountDeletionPreviewSchema,
  accountDeletionReceiptQuerySchema,
  accountDeletionReceiptSchema,
  type AccountDeletionConfirm,
  type AccountDeletionReceiptQuery,
  type ApiError,
} from '@parenting/contracts';
import type { Auth } from '../auth/auth.js';
import { checkBusinessCsrf } from '../auth/security.js';
import type { Database } from '../db/client.js';
import { accountDeletionRepository } from './account-repository.js';
import {
  AccountRecoveryError,
  type AccountRecoveryJournal,
} from './recovery-journal.js';

const passwordWindowMs = 10 * 60 * 1000;
const maxPasswordAttempts = 5;

function changedPreview(reply: FastifyReply) {
  return reply.code(409).send({
    code: 'CONFLICT',
    message: '注销预览已失效，请重新核对范围',
  } satisfies ApiError);
}

export function accountDeletionRoutes(
  db: Database,
  auth: Auth,
  secret: string,
  journal?: AccountRecoveryJournal,
) {
  const repository = accountDeletionRepository(db, secret, journal);
  const attempts = new Map<string, { expiresAt: number; count: number }>();

  function reservePasswordAttempt(ownerId: string) {
    const now = Date.now();
    for (const [id, window] of attempts)
      if (window.expiresAt <= now) attempts.delete(id);
    const window = attempts.get(ownerId) ?? {
      expiresAt: now + passwordWindowMs,
      count: 0,
    };
    if (window.count >= maxPasswordAttempts) return false;
    window.count++;
    attempts.set(ownerId, window);
    return true;
  }

  return {
    registerPrivate(app: FastifyInstance) {
      app.post(
        '/api/account-deletion/preview',
        {
          schema: {
            body: { type: 'object', additionalProperties: false },
            response: {
              200: accountDeletionPreviewSchema,
              401: apiErrorSchema,
            },
          },
        },
        async (request, reply) => {
          const preview = await repository.preview({
            ownerId: request.accountId,
            sessionId: request.loginSessionId,
          });
          return (
            preview ??
            reply.code(401).send({
              code: 'UNAUTHORIZED',
              message: '请先登录后继续',
            } satisfies ApiError)
          );
        },
      );

      app.post<{ Body: AccountDeletionConfirm }>(
        '/api/account-deletion/confirm',
        {
          schema: {
            body: accountDeletionConfirmSchema,
            response: { 200: accountDeletionReceiptSchema },
          },
        },
        async (request, reply) => {
          const ownerId = request.accountId;
          if (!repository.validPreview(ownerId, request.body.previewToken))
            return changedPreview(reply);
          if (!reservePasswordAttempt(ownerId))
            return reply.code(429).send({
              code: 'RATE_LIMITED',
              message: '密码验证次数过多，请稍后重试',
            } satisfies ApiError);
          const headers = fromNodeHeaders(request.headers);
          const verification = await auth.api.verifyPassword({
            headers,
            body: { password: request.body.password },
            asResponse: true,
          });
          if (verification.status >= 500)
            return reply.code(503).send({
              code: 'INTERNAL_ERROR',
              message: '暂时无法验证密码，请稍后重试',
            } satisfies ApiError);
          if (!verification.ok)
            return reply.code(403).send({
              code: 'AUTH_FAILED',
              message: '密码验证未通过，请核对后重试',
            } satisfies ApiError);

          let receipt: Awaited<ReturnType<typeof repository.confirm>>;
          try {
            receipt = await repository.confirm(
              { ownerId, sessionId: request.loginSessionId },
              request.body,
            );
          } catch (error) {
            if (!(error instanceof AccountRecoveryError)) throw error;
            request.log.warn({ requestId: request.id }, '账号恢复记录未就绪');
            return reply.code(503).send({
              code: 'INTERNAL_ERROR',
              message: '暂时无法完成注销核对，请稍后重试',
            } satisfies ApiError);
          }
          if (!receipt) return changedPreview(reply);
          attempts.delete(ownerId);
          const signOut = await auth.api.signOut({ headers, asResponse: true });
          const cookies = signOut.headers.getSetCookie();
          if (cookies.length) reply.header('Set-Cookie', cookies);
          return receipt;
        },
      );
    },

    registerReceipt(app: FastifyInstance) {
      app.post<{ Body: AccountDeletionReceiptQuery }>(
        '/api/account-deletion/receipt',
        {
          onRequest: async (request, reply) =>
            checkBusinessCsrf(request, reply),
          schema: {
            body: accountDeletionReceiptQuerySchema,
            response: { 200: accountDeletionReceiptSchema },
          },
        },
        async (request, reply) => {
          const receipt = await repository.receipt(request.body.receiptToken);
          return (
            receipt ??
            reply.code(404).send({
              code: 'NOT_FOUND',
              message: '暂时无法核实注销结果',
            } satisfies ApiError)
          );
        },
      );
    },
  };
}
