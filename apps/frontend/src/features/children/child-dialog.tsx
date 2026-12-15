import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import type { Child } from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAccount } from '@/features/auth/auth-context';
import { actionsChanged } from '@/features/action-cards/api';
import { memoriesChanged } from '@/features/memories/api';
import { MutationError, RequestState } from '@/features/navigation/page';
import { childDialogBackground } from '@/lib/child-dialog-routes';
import { childDeleted } from './child-events';
import { ChildEditor } from './child-editor';
import { ChildrenPage } from './children-pages';
import {
  DeleteChild,
  DeletedChildReceipt,
  childReceiptPath,
  type ChildDeletionReceipt,
} from './delete-child';
import { useMutation, usePageData } from './use-page-data';

type Mode = 'create' | 'edit';

export function ChildDialogPage({ mode }: { mode: Mode }) {
  return (
    <>
      <ChildrenPage />
      <ChildDialogGuard mode={mode} />
    </>
  );
}

export function ChildDialogGuard({ mode }: { mode: Mode }) {
  const auth = useAccount();
  const { id } = useParams();
  const location = useLocation();
  if (auth.loading || auth.unavailable || !auth.user) return null;
  if (
    id &&
    mode === 'edit' &&
    new URLSearchParams(location.search).get('delete') === '1'
  )
    return <ChildDeletionRoute key={`${auth.user.id}:${id}`} id={id} />;
  return (
    <ChildDialog key={`${auth.user.id}:${mode}:${id ?? ''}`} mode={mode} />
  );
}

function ChildDeletionRoute({ id }: { id: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <DeleteChild
      id={id}
      onResult={() => {
        void navigate(`/children/${id}/edit`, {
          replace: true,
          state: location.state,
        });
      }}
      onDismiss={() => {
        if (childDialogBackground(location)) void navigate(-1);
        else void navigate('/children', { replace: true });
      }}
    />
  );
}

function ChildDialog({ mode }: { mode: Mode }) {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const background = childDialogBackground(location);
  const child = usePageData<Child>(
    id && mode === 'edit' ? `/children/${id}` : null,
  );
  const lookup = child.status === 404;
  const recovery = usePageData<ChildDeletionReceipt>(
    id && lookup ? childReceiptPath(id) : null,
  );
  const receipt = lookup && !recovery.error ? recovery.data : null;
  const state = lookup ? recovery : child;
  const mutation = useMutation();
  const opener = useRef<HTMLElement | null>(null);
  const receiptTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!receipt) return;
    window.dispatchEvent(
      new CustomEvent(childDeleted, { detail: receipt.targetId }),
    );
    window.dispatchEvent(new Event('parenting:children-changed'));
    if (receipt.affected.conversations)
      window.dispatchEvent(new Event('parenting:conversations-changed'));
    if (receipt.affected.actions) actionsChanged();
    if (receipt.affected.memories)
      window.dispatchEvent(new Event(memoriesChanged));
    const frame = requestAnimationFrame(() => receiptTitle.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [receipt]);

  function close() {
    if (mutation.pending) return;
    if (background) void navigate(-1);
    else void navigate('/children', { replace: true });
  }

  const title = receipt
    ? '孩子档案已删除'
    : mode === 'create'
      ? '创建档案'
      : '编辑档案';
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className={
          receipt
            ? 'flex max-h-[calc(100svh-2rem)] min-h-0 flex-col overflow-hidden'
            : 'max-h-[calc(100svh-2rem)] overflow-y-auto'
        }
        showCloseButton={!mutation.pending}
        onOpenAutoFocus={() => {
          opener.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (document.querySelector('[data-slot="dialog-content"]')) return;
          const candidates = [
            opener.current,
            document.querySelector<HTMLElement>('[data-child-dialog-trigger]'),
            document.querySelector<HTMLElement>('[aria-label="打开会话侧栏"]'),
            document.querySelector<HTMLElement>('main h1'),
          ];
          candidates
            .find(
              (node) =>
                node?.isConnected &&
                node !== document.body &&
                !node.matches(':disabled') &&
                node.getClientRects().length,
            )
            ?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          if (mutation.pending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (mutation.pending) event.preventDefault();
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle ref={receiptTitle} tabIndex={receipt ? -1 : undefined}>
            {title}
          </DialogTitle>
          <DialogDescription>
            {receipt
              ? '绑定会话和关联资料已清理。'
              : lookup
                ? '正在核对该档案的删除结果。'
                : '填写昵称，选择生日或手动年龄；不会修改已有会话的对象。'}
          </DialogDescription>
        </DialogHeader>
        {receipt ? (
          <>
            <div
              className="min-h-0 overflow-y-auto overscroll-contain pr-1 scrollbar-thin"
              tabIndex={0}
            >
              <DeletedChildReceipt receipt={receipt} />
            </div>
            <DialogFooter className="shrink-0 flex-row justify-end">
              <Button asChild variant="outline">
                <Link to="/children" replace>
                  返回孩子档案
                </Link>
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <RequestState
              loading={state.loading}
              error={state.error}
              status={state.status}
              retry={state.reload}
            />
            <MutationError message={mutation.error} />
            {lookup && !state.loading && state.status === 404 ? (
              <Button
                type="button"
                variant="outline"
                className="w-fit"
                onClick={child.reload}
              >
                重新核对删除结果
              </Button>
            ) : null}
            {mode === 'create' || (!child.error && child.data) ? (
              <ChildEditor
                key={child.data?.id ?? 'new'}
                child={child.data}
                pending={mutation.pending}
                perform={mutation.perform}
                onCancel={close}
                onSave={() => {
                  window.dispatchEvent(new Event('parenting:children-changed'));
                  close();
                }}
              />
            ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
