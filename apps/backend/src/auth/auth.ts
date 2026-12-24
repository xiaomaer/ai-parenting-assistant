import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { eq } from 'drizzle-orm';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { getPasswordError } from '@parenting/contracts';
import type { Database } from '../db/client.js';
import * as schema from '../db/schema.js';
import type { AuthConfig } from '../config.js';

export function createAuth(db: Database, config: AuthConfig) {
  return betterAuth({
    appName: 'AI 养育助手',
    ...(config.baseURL && { baseURL: config.baseURL }),
    basePath: '/api/auth',
    secret: config.secret,
    ...(config.trustedOrigins.length > 0 && {
      trustedOrigins: config.trustedOrigins,
    }),
    database: drizzleAdapter(db, { provider: 'pg', schema, transaction: true }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !config.allowRegistration,
      autoSignIn: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    advanced: {
      useSecureCookies:
        !config.baseURL || config.baseURL.startsWith('https://'),
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
      ipAddress: { ipAddressHeaders: ['x-parenting-client-ip'] },
    },
    rateLimit: { enabled: true, storage: 'memory' },
    logger: { disabled: true },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (
          context.path !== '/sign-up/email' ||
          !config.allowRegistration ||
          typeof context.body?.email !== 'string'
        )
          return;
        if (
          typeof context.body.password === 'string' &&
          getPasswordError(context.body.password)
        ) {
          throw new APIError('BAD_REQUEST', {
            code: 'INVALID_PASSWORD_FORMAT',
            message: '密码不符合注册要求',
          });
        }
        const [existing] = await db
          .select({ id: schema.user.id })
          .from(schema.user)
          .where(eq(schema.user.email, context.body.email.toLowerCase()));
        if (existing)
          throw new APIError('UNPROCESSABLE_ENTITY', {
            code: 'USER_ALREADY_EXISTS',
            message: '该邮箱已注册，请直接登录',
          });
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
