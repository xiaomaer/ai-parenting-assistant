import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
  type SetStateAction,
} from 'react';
import type {
  ActionCard,
  ActionContext,
  ActionContinuation,
} from '@parenting/contracts';

type Pending = { continuation: ActionContinuation; card: ActionCard };
type Workspace = {
  drafts: Record<string, string>;
  selections: Record<string, Pending | undefined>;
  pending: Pending | null;
  setDraft: (id: string, value: SetStateAction<string>) => void;
  stage: (value: Pending | null) => void;
  select: (id: string, value: Pending | undefined) => void;
  discardDeletedAction: (id: string, conversationId?: string) => void;
};
const Context = createContext<Workspace | null>(null);

// 仅存在于当前已登录页面树；退出 / 换账号即卸载，不写浏览器存储或历史状态。
export function ActionWorkspaceProvider({ children }: { children: ReactNode }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [selections, setSelections] = useState<Workspace['selections']>({});
  const [pending, stage] = useState<Pending | null>(null);
  const discardDeletedAction = useCallback(
    (id: string, conversationId?: string) => {
      function affected(value: Pending | null | undefined) {
        return (
          value?.card.id === id ||
          (conversationId !== undefined &&
            value?.continuation.conversationId === conversationId)
        );
      }

      setSelections((prior) => {
        const entries = Object.entries(prior);
        const remaining = entries.filter(([, value]) => !affected(value));
        return remaining.length === entries.length
          ? prior
          : Object.fromEntries(remaining);
      });
      stage((prior) => (affected(prior) ? null : prior));
    },
    [],
  );
  return (
    <Context
      value={{
        drafts,
        selections,
        pending,
        stage,
        discardDeletedAction,
        setDraft: (id, value) =>
          setDrafts((prior) => ({
            ...prior,
            [id]: typeof value === 'function' ? value(prior[id] ?? '') : value,
          })),
        select: (id, value) =>
          setSelections((prior) => ({ ...prior, [id]: value })),
      }}
    >
      {children}
    </Context>
  );
}

export function useActionWorkspace() {
  const value = useContext(Context);
  if (!value) throw new Error('行动工作区尚未初始化');
  return value;
}

export function selectedActionContext(
  value: Pending | undefined,
): ActionContext | undefined {
  return value?.continuation.actionContext;
}
