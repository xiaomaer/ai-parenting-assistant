import { useRef } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import type { Child } from '@parenting/contracts';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAccount } from '@/features/auth/auth-context';
import { MutationError, RequestState } from '@/features/navigation/page';
import { childDialogBackground } from '@/lib/child-dialog-routes';
import { ChildEditor } from './child-editor';
import { ChildrenPage } from './children-pages';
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
  if (auth.loading || auth.unavailable || !auth.user) return null;
  return (
    <ChildDialog key={`${auth.user.id}:${mode}:${id ?? ''}`} mode={mode} />
  );
}

function ChildDialog({ mode }: { mode: Mode }) {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const background = childDialogBackground(location);
  const child = usePageData<Child>(mode === 'edit' ? `/children/${id}` : null);
  const mutation = useMutation();
  const opener = useRef<HTMLElement | null>(null);

  function close() {
    if (mutation.pending) return;
    if (background) void navigate(-1);
    else void navigate('/children', { replace: true });
  }

  const title = mode === 'create' ? '创建档案' : '编辑档案';
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="max-h-[calc(100svh-2rem)] overflow-y-auto"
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
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            填写昵称，选择生日或手动年龄；不会修改已有会话的对象。
          </DialogDescription>
        </DialogHeader>
        <RequestState
          loading={child.loading}
          error={child.error}
          status={child.status}
          retry={child.reload}
        />
        <MutationError message={mutation.error} />
        {mode === 'create' || child.data ? (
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
      </DialogContent>
    </Dialog>
  );
}
