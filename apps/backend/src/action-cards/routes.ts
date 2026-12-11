import type { FastifyInstance } from 'fastify';
import {
  actionCreateSchema,
  actionUpdateSchema,
  actionFeedbackSchema,
  actionContinueSchema,
  objectIdSchema,
  paginationSchema,
  type ActionCreate,
  type ActionUpdate,
  type ActionFeedbackUpdate,
  type ActionContinue,
  type Pagination,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { ActionError } from './errors.js';
import { actionRepository } from './repository.js';

export function registerActionRoutes(app: FastifyInstance, db: Database) {
  const repository = actionRepository(db);
  app.register(async (scope) => {
    scope.setErrorHandler((error, _request, reply) => {
      if (error instanceof ActionError)
        return reply
          .code(error.statusCode)
          .send({ code: error.code, message: error.message });
      throw error;
    });
    scope.get<{ Params: { id: string } }>(
      '/api/runs/:id/action-draft',
      { schema: { params: objectIdSchema } },
      (request) => repository.draft(request.accountId, request.params.id),
    );
    scope.get<{ Querystring: Pagination }>(
      '/api/actions',
      { schema: { querystring: paginationSchema } },
      (request) => repository.list(request.accountId, request.query),
    );
    scope.post<{ Body: ActionCreate }>(
      '/api/actions',
      { schema: { body: actionCreateSchema } },
      async (request, reply) =>
        reply
          .code(201)
          .send(await repository.create(request.accountId, request.body)),
    );
    scope.get<{ Params: { id: string } }>(
      '/api/actions/:id',
      { schema: { params: objectIdSchema } },
      (request) => repository.get(request.accountId, request.params.id),
    );
    scope.patch<{ Params: { id: string }; Body: ActionUpdate }>(
      '/api/actions/:id',
      { schema: { params: objectIdSchema, body: actionUpdateSchema } },
      (request) =>
        repository.update(request.accountId, request.params.id, request.body),
    );
    scope.put<{ Params: { id: string }; Body: ActionFeedbackUpdate }>(
      '/api/actions/:id/feedback',
      { schema: { params: objectIdSchema, body: actionFeedbackSchema } },
      (request) =>
        repository.feedback(request.accountId, request.params.id, request.body),
    );
    scope.post<{ Params: { id: string }; Body: ActionContinue }>(
      '/api/actions/:id/continue',
      { schema: { params: objectIdSchema, body: actionContinueSchema } },
      (request) =>
        repository.continue(request.accountId, request.params.id, request.body),
    );
  });
}
