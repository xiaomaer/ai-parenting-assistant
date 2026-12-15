import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
  type SetStateAction,
} from 'react';
import type {
  ActionCard,
  ActionContext,
  ActionContinuation,
} from '@parenting/contracts';
import { childDeleted } from '@/features/children/child-events';

type Draft = { childId: string | null; text: string };
type Pending = {
  childId: string | null;
  continuation: ActionContinuation;
  card: ActionCard;
};
type Workspace = {
  drafts: Record<string, Draft>;
  deletedChildren: ReadonlySet<string>;
  deletedConversations: ReadonlySet<string>;
  selections: Record<string, Pending | undefined>;
  pending: Pending | null;
  setDraft: (
    id: string,
    childId: string | null,
    value: SetStateAction<string>,
  ) => void;
  stage: (value: Pending | null) => void;
  select: (id: string, value: Pending | undefined) => void;
  discardDeletedAction: (id: string, conversationId?: string) => void;
  discardDeletedConversation: (id: string) => void;
};
const Context = createContext<Workspace | null>(null);

// 仅存在于当前已登录页面树；退出 / 换账号即卸载，不写浏览器存储或历史状态。
export function ActionWorkspaceProvider({ children }: { children: ReactNode }) {
  const [local, setLocal] = useState<
    Pick<Workspace, 'drafts' | 'deletedConversations' | 'deletedChildren'>
  >({
    drafts: {},
    deletedChildren: new Set<string>(),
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
          ...prior,
          drafts,
          deletedConversations: new Set(prior.deletedConversations).add(id),
        };
      });
      discardSelections((value) => value?.continuation.conversationId === id);
    },
    [discardSelections],
  );
  useEffect(() => {
    const discardDeletedChild = (event: Event) => {
      const { detail: id } = event as CustomEvent<string>;
      setLocal((prior) => {
        if (prior.deletedChildren.has(id)) return prior;
        return {
          ...prior,
          drafts: Object.fromEntries(
            Object.entries(prior.drafts).filter(
              ([, draft]) => draft.childId !== id,
            ),
          ),
          deletedChildren: new Set(prior.deletedChildren).add(id),
        };
      });
      discardSelections((value) => value?.childId === id);
    };

    window.addEventListener(childDeleted, discardDeletedChild);
    return () => window.removeEventListener(childDeleted, discardDeletedChild);
  }, [discardSelections]);
  return (
    <Context
      value={{
        ...local,
        selections,
        pending,
        stage,
        discardDeletedAction,
        discardDeletedConversation,
        setDraft: (id, childId, value) =>
          setLocal((prior) => {
            if (
              prior.deletedConversations.has(id) ||
              (childId && prior.deletedChildren.has(childId))
            )
              return prior;
            const text =
              typeof value === 'function'
                ? value(prior.drafts[id]?.text ?? '')
                : value;
            return {
              ...prior,
              drafts: { ...prior.drafts, [id]: { childId, text } },
            };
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
