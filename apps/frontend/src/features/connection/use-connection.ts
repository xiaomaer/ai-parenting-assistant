import { useEffect, useState } from 'react';
import { fetchHealth } from '../../lib/health';

export function useConnection() {
  const [status, setStatus] = useState<'checking' | 'connected' | 'failed'>(
    'checking',
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setStatus('checking');
    const timeout = setTimeout(() => controller.abort(), 5000);
    void fetchHealth(controller.signal)
      .then(() => {
        if (current) setStatus('connected');
      })
      .catch(() => {
        if (current) setStatus('failed');
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      current = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  return { status, retry: () => setAttempt((value) => value + 1) };
}
