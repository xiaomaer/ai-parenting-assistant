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
  deletedConversations: ReadonlySet<string>;
  selections: Record<string, Pending | undefined>;
  pending: Pending | null;
  setDraft: (id: string, value: SetStateAction<string>) => void;
  stage: (value: Pending | null) => void;
  select: (id: string, value: Pending | undefined) => void;
  discardDeletedAction: (id: string, conversationId?: string) => void;
  discardDeletedConversation: (id: string) => void;
};
const Context = createContext<Workspace | null>(null);

// 仅存在于当前已登录页面树；退出 / 换账号即卸载，不写浏览器存储或历史状态。
export function ActionWorkspaceProvider({ children }: { children: ReactNode }) {
  const [local, setLocal] = useState<
    Pick<Workspace, 'drafts' | 'deletedConversations'>
  >({
    drafts: {},
    deletedConversations: new Set<string>(),
  });
  const [selections, setSelections] = useState<Workspace['selections']>({});
  const [pending, stage] = useState<Pending | null>(null);
  const discardSelections = useCallback(
    (affected: (value: Pending | null | undefined) => boolean) => {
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
  const discardDeletedAction = useCallback(
    (id: string, conversationId?: string) => {
      discardSelections(
        (value) =>
          value?.card.id === id ||
          (conversationId !== undefined &&
            value?.continuation.conversationId === conversationId),
      );
    },
    [discardSelections],
  );
  const discardDeletedConversation = useCallback(
    (id: string) => {
      setLocal((prior) => {
        if (prior.deletedConversations.has(id)) return prior;
        const drafts = { ...prior.drafts };
        delete drafts[id];
        return {
          drafts,
          deletedConversations: new Set(prior.deletedConversations).add(id),
        };
      });
      discardSelections((value) => value?.continuation.conversationId === id);
    },
    [discardSelections],
  );
  return (
    <Context
      value={{
        ...local,
        selections,
        pending,
        stage,
        discardDeletedAction,
        discardDeletedConversation,
        setDraft: (id, value) =>
          setLocal((prior) => {
            if (prior.deletedConversations.has(id)) return prior;
            const draft =
              typeof value === 'function'
                ? value(prior.drafts[id] ?? '')
                : value;
            return { ...prior, drafts: { ...prior.drafts, [id]: draft } };
          }),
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
