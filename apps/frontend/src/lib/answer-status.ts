// 会话编号由服务端生成。仅记录待查看的运行编号，不在浏览器存储问答正文。
const key = (id: string) => `parenting:pending-answer:${id}`;

const pending = new Map<string, string | null>();

export function trackedAnswer(id: string) {
  // 写入失败时，仍能读到的旧值也不能覆盖本页已更新的状态。
  const local = pending.get(id);
  if (local !== undefined) return local;
  try {
    return localStorage.getItem(key(id));
  } catch {
    return null;
  }
}

function change(id: string, runId: string | null) {
  if (trackedAnswer(id) === runId) return;
  try {
    if (runId) localStorage.setItem(key(id), runId);
    else localStorage.removeItem(key(id));
    pending.delete(id);
  } catch {
    pending.set(id, runId);
  }
  window.dispatchEvent(new Event(key(id)));
}

export function watchAnswer(id: string, update: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key !== key(id)) return;
    pending.delete(id);
    update();
  };

  window.addEventListener(key(id), update);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(key(id), update);
    window.removeEventListener('storage', storage);
  };
}

export function trackAnswer(id: string, runId: string) {
  change(id, runId);
}

export function markAnswerRead(id: string, runId: string) {
  if (trackedAnswer(id) === runId) change(id, null);
}
