import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { DataDeletionTarget } from '@parenting/contracts';

type PreviewTarget =
  DataDeletionTarget | { targetType: 'account'; targetId: string };

const lifetimeMs = 10 * 60 * 1000;

export function deletionFingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function deletionPreviewTokens(secret: string) {
  function signature(
    ownerId: string,
    target: PreviewTarget,
    expires: string,
    scope: string,
  ) {
    return createHmac('sha256', secret)
      .update(
        JSON.stringify([
          'data-deletion-preview-v1',
          ownerId,
          target.targetType,
          target.targetId,
          expires,
          scope,
        ]),
      )
      .digest();
  }

  return {
    issue(ownerId: string, target: PreviewTarget, scope: string) {
      const expires = String(Date.now() + lifetimeMs);
      const mac = signature(ownerId, target, expires, scope).toString('hex');
      return {
        previewToken: `${expires}.${scope}.${mac}`,
        expiresAt: new Date(Number(expires)).toISOString(),
      };
    },
    read(ownerId: string, target: PreviewTarget, token: string) {
      const parts = /^(\d{13})\.([0-9a-f]{64})\.([0-9a-f]{64})$/u.exec(token);
      if (!parts || Number(parts[1]) <= Date.now()) return null;
      const [, expires, scope, mac] = parts;
      if (!expires || !scope || !mac) return null;
      return timingSafeEqual(
        Buffer.from(mac, 'hex'),
        signature(ownerId, target, expires, scope),
      )
        ? { scope, expires: Number(expires) }
        : null;
    },
  };
}
