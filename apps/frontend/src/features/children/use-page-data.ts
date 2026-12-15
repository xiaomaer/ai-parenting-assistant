import { useCallback, useEffect, useRef, useState } from 'react';
import type { Page } from '@parenting/contracts';
import { ContextRequestError, contextRequest } from '@/lib/context-api';

export function usePageData<T>(path: string | null, refreshEvent?: string) {
  const [result, setResult] = useState<{
    path: string | null;
    data: T | null;
    error: string;
    status?: number;
  }>({ path, data: null, error: '' });
  const [loading, setLoading] = useState(!!path);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => {
    setLoading(true);
    setAttempt((value) => value + 1);
  }, []);
  useEffect(() => {
    if (!refreshEvent) return;
    window.addEventListener(refreshEvent, reload);
    return () => window.removeEventListener(refreshEvent, reload);
  }, [refreshEvent, reload]);
  useEffect(() => {
    const controller = new AbortController();
    setResult((previous) => ({
      path,
      data: previous.path === path ? previous.data : null,
      error: '',
    }));
    setLoading(!!path);
    if (path)
      void contextRequest<T>(path, { signal: controller.signal })
        .then((data) => {
          if (!controller.signal.aborted) setResult({ path, data, error: '' });
        })
        .catch((error) => {
          if (!controller.signal.aborted)
            setResult((previous) => ({
              path,
              data: previous.path === path ? previous.data : null,
              error: error instanceof Error ? error.message : '请稍后重试',
              status: error instanceof ContextRequestError ? error.status : 0,
            }));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    return () => controller.abort();
  }, [path, attempt]);
  const current = result.path === path;
  return {
    data: current ? result.data : null,
    loading: !!path && (!current || loading),
    error: current ? result.error : '',
    status: current ? result.status : undefined,
    reload,
  };
}

export function useMutation() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function perform<T>(action: () => Promise<T>): Promise<T | null> {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      const data = await action();
      return mounted.current ? data : null;
    } catch (error) {
      if (mounted.current)
        setError(error instanceof Error ? error.message : '操作未成功，请重试');
      return null;
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }

  return { pending, error, perform, clearError: () => setError('') };
}

export function usePageList<T>(path: string, refreshEvent?: string) {
  const first = usePageData<Page<T>>(path);
  const [extra, setExtra] = useState<T[]>([]);
  const [more, setMore] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [moreError, setMoreError] = useState('');
  const moreRequest = useRef<AbortController | null>(null);
  const reload = useCallback(() => {
    moreRequest.current?.abort();
    moreRequest.current = null;
    setExtra([]);
    setMore(null);
    setPending(false);
    setMoreError('');
    first.reload();
  }, [first.reload]);
  useEffect(() => {
    if (!refreshEvent) return;
    window.addEventListener(refreshEvent, reload);
    return () => window.removeEventListener(refreshEvent, reload);
  }, [refreshEvent, reload]);
  useEffect(
    () => () => {
      moreRequest.current?.abort();
      moreRequest.current = null;
    },
    [path],
  );
  const items = [...(first.data?.items ?? []), ...extra];

  async function loadMore() {
    if (moreRequest.current || first.loading) return;
    const controller = new AbortController();
    moreRequest.current = controller;
    setPending(true);
    setMoreError('');
    try {
      const page = await contextRequest<Page<T>>(
        `${path}${path.includes('?') ? '&' : '?'}offset=${items.length}`,
        { signal: controller.signal },
      );
      if (!controller.signal.aborted) {
        setExtra((rows) => [...rows, ...page.items]);
        setMore(page.hasMore);
      }
    } catch (error) {
      if (!controller.signal.aborted)
        setMoreError(error instanceof Error ? error.message : '请稍后重试');
    } finally {
      if (moreRequest.current === controller) {
        moreRequest.current = null;
        setPending(false);
      }
    }
  }

  return {
    ...first,
    items,
    hasMore: more ?? first.data?.hasMore ?? false,
    loadMore,
    pending,
    moreError,
    reload,
  };
}
