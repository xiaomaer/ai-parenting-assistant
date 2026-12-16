import type { FastifyInstance } from 'fastify';
import {
  ageInMonths,
  categories,
  categoriesSchema,
  categoryParamsSchema,
  discoveryPageSchema,
  discoverQuerySchema,
  followsSchema,
  followStateSchema,
  getAgeError,
  needsAgeConfirmation,
  todayInShanghai,
  type CategoryId,
  type DiscoverQuery,
} from '@parenting/contracts';
import { contextRepository } from '../children/repository.js';
import type { Database } from '../db/client.js';
import { discover, followRepository } from './repository.js';

export function registerDiscoveryRoutes(app: FastifyInstance, db: Database) {
  const follows = followRepository(db);
  const context = contextRepository(db);

  app.get(
    '/api/categories',
    { schema: { response: { 200: categoriesSchema } } },
    () => categories,
  );
  app.get(
    '/api/follows',
    { schema: { response: { 200: followsSchema } } },
    (request) => follows.list(request.accountId),
  );

  app.route<{ Params: { category: CategoryId } }>({
    method: ['PUT', 'DELETE'],
    url: '/api/follows/:category',
    schema: {
      params: categoryParamsSchema,
      body: { type: 'object', additionalProperties: false },
      response: { 200: followStateSchema },
    },
    handler: (request) =>
      follows.set(
        request.accountId,
        request.params.category,
        request.method === 'PUT',
      ),
  });

  app.get<{ Querystring: DiscoverQuery }>(
    '/api/discover',
    {
      schema: {
        querystring: discoverQuerySchema,
        response: { 200: discoveryPageSchema },
      },
    },
    async (request, reply) => {
      const query = request.query;
      if (!query.childId)
        return discover(db, query, query.months ?? null, false);

      const child = await context.getChild(request.accountId, query.childId);
      if (!child)
        return reply
          .code(404)
          .send({ code: 'NOT_FOUND', message: '接口不存在' });

      const today = todayInShanghai();
      const age = child.age;
      const confirmed =
        query.confirmedVersion === child.version && query.confirmedOn === today;
      const needsConfirmation = needsAgeConfirmation(age, today) && !confirmed;
      const months =
        age && !needsConfirmation && !getAgeError(age, today)
          ? ageInMonths(age, today)
          : null;
      return discover(db, query, months, needsConfirmation);
    },
  );
}
