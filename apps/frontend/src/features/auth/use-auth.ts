import { useEffect, useRef, useState } from 'react';
import type { AuthConfigResponse } from '@parenting/contracts';
import { authClient } from '@/lib/auth-client';

export function useAuth() {
  const session = authClient.useSession();
  const [config, setConfig] = useState<AuthConfigResponse | null>(null);
  const [configError, setConfigError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [invalidated, setInvalidated] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    const invalidate = () => {
      setInvalidated(true);
      void session.refetch();
    };

    window.addEventListener('parenting:unauthorized', invalidate);
    return () =>
      window.removeEventListener('parenting:unauthorized', invalidate);
  }, [session.refetch]);

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    const timeout = setTimeout(() => controller.abort(), 10000);
    setConfigError(false);
    void fetch('/api/auth-config', {
      credentials: 'same-origin',
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const body: unknown = await response.json();
        if (
          !body ||
          typeof body !== 'object' ||
          !('allowRegistration' in body) ||
          typeof body.allowRegistration !== 'boolean'
        )
          throw new Error();
        if (!controller.signal.aborted)
          setConfig({ allowRegistration: body.allowRegistration });
      })
      .catch(() => {
        if (current) setConfigError(true);
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      current = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  async function run(
    action: () => Promise<{ error: { message?: string | undefined } | null }>,
  ) {
    if (submitting.current) return false;
    submitting.current = true;
    setPending(true);
    setError('');
    try {
      const result = await action();
      if (result.error) {
        setError(result.error.message || '操作未成功，请稍后重试');
        return false;
      }
      await session.refetch();
      setInvalidated(false);
      return true;
    } catch {
      setError('暂时无法连接服务，请检查连接后重试');
      return false;
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return {
    user: invalidated ? null : (session.data?.user ?? null),
    loading: session.isPending || (!config && !configError),
    unavailable: !!session.error || configError,
    allowRegistration: config?.allowRegistration ?? false,
    pending,
    error,
    clearError: () => setError(''),
    retry: () => {
      setAttempt((value) => value + 1);
      void session.refetch();
    },
    signUp: (email: string, password: string) =>
      run(() =>
        authClient.signUp.email({
          email,
          password,
          name: email.split('@')[0]!,
        }),
      ),
    signIn: (email: string, password: string) =>
      run(() => authClient.signIn.email({ email, password })),
    signOut: () => run(() => authClient.signOut()),
    revokeSessions: () => run(() => authClient.revokeSessions()),
  };
}
