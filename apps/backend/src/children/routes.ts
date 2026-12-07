import type { FastifyInstance } from 'fastify';
import {
  childCreateSchema,
  childUpdateSchema,
  childSchema,
  conversationCreateSchema,
  conversationUpdateSchema,
  conversationSchema,
  conversationDetailSchema,
  objectIdSchema,
  paginationSchema,
  pageSchema,
  type ChildCreate,
  type ChildUpdate,
  type ConversationCreate,
  type ConversationUpdate,
  type Pagination,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { ContextError, contextRepository } from './repository.js';

export function registerContextRoutes(app: FastifyInstance, db: Database) {
  const repository = contextRepository(db);
  // 仅在身份校验后的 scope 内注册；沿用来源、CSRF 与 no-store。
  app.register(async (scope) => {
    scope.setErrorHandler((error, _request, reply) => {
      if (error instanceof ContextError)
        return reply
          .code(error.statusCode)
          .send({ code: error.code, message: error.message });
      throw error;
    });
    scope.get<{ Querystring: Pagination }>(
      '/api/children',
      {
        schema: {
          querystring: paginationSchema,
          response: { 200: pageSchema(childSchema) },
        },
      },
      (request) => repository.listChildren(request.accountId, request.query),
    );
    scope.post<{ Body: ChildCreate }>(
      '/api/children',
      { schema: { body: childCreateSchema, response: { 201: childSchema } } },
      async (request, reply) =>
        reply
          .code(201)
          .send(await repository.createChild(request.accountId, request.body)),
    );
    scope.get<{ Params: { id: string } }>(
      '/api/children/:id',
      { schema: { params: objectIdSchema, response: { 200: childSchema } } },
      async (request, reply) =>
        (await repository.getChild(request.accountId, request.params.id)) ??
        reply.code(404).send({ code: 'NOT_FOUND', message: '接口不存在' }),
    );
    scope.patch<{ Params: { id: string }; Body: ChildUpdate }>(
      '/api/children/:id',
      {
        schema: {
          params: objectIdSchema,
          body: childUpdateSchema,
          response: { 200: childSchema },
        },
      },
      (request) =>
        repository.updateChild(
          request.accountId,
          request.params.id,
          request.body,
        ),
    );
    scope.get<{ Querystring: Pagination }>(
      '/api/conversations',
      {
        schema: {
          querystring: paginationSchema,
          response: { 200: pageSchema(conversationSchema) },
        },
      },
      (request) =>
        repository.listConversations(request.accountId, request.query),
    );
    scope.post<{ Body: ConversationCreate }>(
      '/api/conversations',
      {
        schema: {
          body: conversationCreateSchema,
          response: { 201: conversationSchema },
        },
      },
      async (request, reply) =>
        reply
          .code(201)
          .send(
            await repository.createConversation(
              request.accountId,
              request.body,
            ),
          ),
    );
    scope.get<{ Params: { id: string } }>(
      '/api/conversations/:id',
      {
        schema: {
          params: objectIdSchema,
          response: { 200: conversationDetailSchema },
        },
      },
      async (request, reply) =>
        (await repository.getConversation(
          request.accountId,
          request.params.id,
        )) ??
        reply.code(404).send({ code: 'NOT_FOUND', message: '接口不存在' }),
    );
    scope.patch<{ Params: { id: string }; Body: ConversationUpdate }>(
      '/api/conversations/:id',
      {
        schema: {
          params: objectIdSchema,
          body: conversationUpdateSchema,
          response: { 200: conversationSchema },
        },
      },
      (request) =>
        repository.updateConversation(
          request.accountId,
          request.params.id,
          request.body,
        ),
    );
  });
}
