import type { FastifyInstance } from 'fastify';
import {
  memoryCreateSchema,
  memoryListQuerySchema,
  memoryPageSchema,
  memorySchema,
  memoryUpdateSchema,
  objectIdSchema,
  type MemoryCreate,
  type MemoryListQuery,
  type MemoryUpdate,
} from '@parenting/contracts';
import type { Database } from '../db/client.js';
import { MemoryError, memoryRepository } from './repository.js';

export function registerMemoryRoutes(app: FastifyInstance, db: Database) {
  const repository = memoryRepository(db);
  app.register(async (scope) => {
    scope.setErrorHandler((error, _request, reply) => {
      if (error instanceof MemoryError)
        return reply
          .code(error.statusCode)
          .send({ code: error.code, message: error.message });
      throw error;
    });

    scope.get<{ Querystring: MemoryListQuery }>(
      '/api/memories',
      {
        schema: {
          querystring: memoryListQuerySchema,
          response: { 200: memoryPageSchema },
        },
      },
      (request) => repository.list(request.accountId, request.query),
    );
    scope.get<{ Params: { id: string } }>(
      '/api/memories/:id',
      { schema: { params: objectIdSchema, response: { 200: memorySchema } } },
      (request) => repository.get(request.accountId, request.params.id),
    );
    scope.post<{ Body: MemoryCreate }>(
      '/api/memories',
      { schema: { body: memoryCreateSchema, response: { 201: memorySchema } } },
      async (request, reply) =>
        reply
          .code(201)
          .send(await repository.create(request.accountId, request.body)),
    );
    scope.patch<{ Params: { id: string }; Body: MemoryUpdate }>(
      '/api/memories/:id',
      {
        schema: {
          params: objectIdSchema,
          body: memoryUpdateSchema,
          response: { 200: memorySchema },
        },
      },
      (request) =>
        repository.update(request.accountId, request.params.id, request.body),
    );
  });
}
