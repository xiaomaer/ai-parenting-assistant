import type { FastifyInstance } from 'fastify';
import {
  actionDeletionTargetSchema,
  dataDeletionConfirmSchema,
  dataDeletionPreviewSchema,
  dataDeletionReceiptSchema,
  dataDeletionTargetSchema,
  type ActionDeletionTarget,
  type DataDeletionConfirm,
  type DataDeletionTarget,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { DataDeletionError, dataDeletionRepository } from './repository.js';

export function registerDataDeletionRoutes(
  app: FastifyInstance,
  db: Database,
  secret: string,
) {
  const repository = dataDeletionRepository(db, secret);
  app.register(async (scope) => {
    scope.setErrorHandler((error, _request, reply) => {
      if (error instanceof DataDeletionError)
        return reply
          .code(error.statusCode)
          .send({ code: error.code, message: error.message });
      throw error;
    });
    scope.post<{ Body: DataDeletionTarget }>(
      '/api/data-deletions/preview',
      {
        schema: {
          body: dataDeletionTargetSchema,
          response: { 200: dataDeletionPreviewSchema },
        },
      },
      (request) => repository.preview(request.accountId, request.body),
    );
    scope.post<{ Body: DataDeletionConfirm }>(
      '/api/data-deletions/confirm',
      {
        schema: {
          body: dataDeletionConfirmSchema,
          response: { 200: dataDeletionReceiptSchema },
        },
      },
      (request) => repository.confirm(request.accountId, request.body),
    );
    scope.get<{ Querystring: ActionDeletionTarget }>(
      '/api/data-deletions/receipts',
      {
        schema: {
          querystring: actionDeletionTargetSchema,
          response: { 200: dataDeletionReceiptSchema },
        },
      },
      (request) =>
        repository.actionReceipt(request.accountId, request.query.targetId),
    );
  });
}
