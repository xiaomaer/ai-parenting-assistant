import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, rename, rm, rmdir } from 'node:fs/promises';
import { dirname, isAbsolute, normalize } from 'node:path';
import type { DataDeletionReceipt } from '@parenting/contracts';
import { z } from 'zod';
import { readSecret } from '../config.js';

export class AccountRecoveryError extends Error {}

const id = z.uuid();
const account = z.strictObject({ id, accountId: z.string().min(1) });
const object = z.strictObject({
  id,
  kind: z.literal('object'),
  ownerId: z.string().min(1),
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  deletedChildCreateOperationId: z.string().nullable(),
  receipt: z
    .strictObject({
      targetType: z.enum(['child', 'conversation', 'action', 'memory']),
      targetId: id,
      operationId: id,
      status: z.literal('completed'),
      completedAt: z.iso.datetime(),
      affected: z.record(z.string(), z.int().nonnegative()),
    })
    .transform((value) => value as DataDeletionReceipt),
});
const withdrawal = z.strictObject({
  id,
  kind: z.literal('withdrawal'),
  sourceId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/),
});
const coverage = z.strictObject({ id, kind: z.literal('coverage') });
const library = z.strictObject({
  id,
  kind: z.literal('library'),
  target: z.enum(['source', 'feature', 'deletedSource']),
  targetId: id,
});
const entry = z.union([account, object, withdrawal, coverage, library]);
const state = z.discriminatedUnion('version', [
  z.strictObject({
    version: z.literal(1),
    id,
    completed: z.array(account),
    pending: account.nullable(),
  }),
  z.strictObject({
    version: z.literal(2),
    id,
    completed: z.array(entry),
    pending: entry.nullable(),
  }),
]);
export type AccountRecoveryState = z.infer<typeof state>;
type WithoutId<T> = T extends { id: string } ? Omit<T, 'id'> : never;
export type RecoveryChange = WithoutId<z.infer<typeof entry>>;
export type RecoveryObject = z.infer<typeof object>;

export function readAccountRecoveryJournal(
  env: NodeJS.ProcessEnv = process.env,
) {
  const path = env.ACCOUNT_RECOVERY_JOURNAL;
  const secret = readSecret(env, 'ACCOUNT_RECOVERY_KEY');
  if (!path && !secret) return undefined;
  if (
    !path ||
    !isAbsolute(path) ||
    !secret ||
    !/^[a-f0-9]{64}$/i.test(secret)
  ) {
    throw new AccountRecoveryError(
      '账号恢复记录需要绝对文件路径及独立的 32 字节密钥',
    );
  }
  return accountRecoveryJournal(normalize(path), Buffer.from(secret, 'hex'));
}

function accountRecoveryJournal(path: string, key: Buffer) {
  const folder = dirname(path);
  const lock = `${path}.lock`;

  return {
    async withLock<T>(action: () => Promise<T>): Promise<T> {
      try {
        const directory = await lstat(folder);
        if (!directory.isDirectory() || (directory.mode & 0o077) !== 0)
          throw new Error();
        await mkdir(lock, { mode: 0o700 });
      } catch {
        throw new AccountRecoveryError(
          '账号恢复记录目录不可用、权限过宽或正在使用',
        );
      }
      try {
        return await action();
      } finally {
        await rmdir(lock);
      }
    },

    async read(): Promise<AccountRecoveryState> {
      try {
        const file = await open(
          path,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          const info = await file.stat();
          if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error();
          const data = await file.readFile();
          const decipher = createDecipheriv(
            'aes-256-gcm',
            key,
            data.subarray(0, 12),
          );
          decipher.setAuthTag(data.subarray(12, 28));
          const plaintext = Buffer.concat([
            decipher.update(data.subarray(28)),
            decipher.final(),
          ]);
          return state.parse(JSON.parse(plaintext.toString('utf8')));
        } finally {
          await file.close();
        }
      } catch {
        throw new AccountRecoveryError('账号恢复记录缺失、权限不符或无法鉴别');
      }
    },

    async write(value: AccountRecoveryState, create = false) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      const body = Buffer.concat([
        cipher.update(JSON.stringify(value), 'utf8'),
        cipher.final(),
      ]);
      const temp = `${path}.${randomUUID()}.tmp`;
      try {
        const file = await open(temp, 'wx', 0o600);
        try {
          await file.writeFile(
            Buffer.concat([nonce, cipher.getAuthTag(), body]),
          );
          await file.sync();
        } finally {
          await file.close();
        }
        if (create) await link(temp, path);
        else await rename(temp, path);
        const directory = await open(folder, constants.O_RDONLY);
        try {
          await directory.sync();
        } finally {
          await directory.close();
        }
      } catch {
        throw new AccountRecoveryError('无法持久化账号恢复记录');
      } finally {
        await rm(temp, { force: true });
      }
    },
  };
}

export type AccountRecoveryJournal = ReturnType<typeof accountRecoveryJournal>;
