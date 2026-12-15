import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useMutation } from '@/features/children/use-page-data';
import { MutationError } from '@/features/navigation/page';
import { ContextRequestError, createOperation } from '@/lib/context-api';
import type {
  DataDeletionConfirm,
  DataDeletionPreview,
} from '@parenting/contracts';
import { DeletionTime } from './deletion-result';

type Confirmation = Pick<DataDeletionConfirm, 'operationId' | 'previewToken'>;
type PreviewToken = Pick<DataDeletionPreview, 'previewToken' | 'expiresAt'>;

type Recovery = 'unknown' | 'conflict' | 'retry';

export function RecoverableDeletionDialog<
  Preview extends PreviewToken,
  Receipt,
>({
  title,
  description,
  load,
  submit,
  lookup,
  renderPreview,
  onDeleted,
  onUncertainClose,
  onDismiss,
}: {
  title: string;
  description: string;
  load: () => Promise<Preview>;
  submit: (confirmation: Confirmation) => Promise<Receipt>;
  lookup: () => Promise<Receipt>;
  renderPreview: (preview: Preview) => ReactNode;
  onDeleted: (receipt: Receipt) => void;
  onUncertainClose?: () => void;
  onDismiss?: () => void;
}) {
  const openedByRoute = !!onDismiss;
  const [open, setOpen] = useState(openedByRoute);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [expired, setExpired] = useState(false);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const mutation = useMutation();
  const operation = useRef(createOperation());
  const opener = useRef<HTMLElement | null>(null);

  const loadOnMount = useEffectEvent(loadPreview);
  useEffect(() => {
    if (openedByRoute) void loadOnMount();
  }, [openedByRoute]);

  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(preview.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [preview]);

  function showReceipt(receipt: Receipt) {
    setOpen(false);
    onDeleted(receipt);
  }

  async function loadPreview() {
    const needsReceipt = recovery !== null || expired;
    setPreview(null);
    setExpired(false);
    setRecovery(null);
    const result = await mutation.perform(async () => {
      try {
        return { preview: await load() };
      } catch (error) {
        if (
          needsReceipt ||
          (error instanceof ContextRequestError && error.status === 404)
        ) {
          const receipt = await readReceipt(false);
          if (receipt) return { receipt };
        }
        throw error;
      }
    });
    if (result?.receipt) showReceipt(result.receipt);
    else if (result?.preview) {
      setPreview(result.preview);
      setRecovery(null);
    }
  }

  async function readReceipt(conflict: boolean) {
    setRecovery(conflict ? 'conflict' : 'unknown');
    try {
      return await lookup();
    } catch (error) {
      if (!(error instanceof ContextRequestError && error.status === 404))
        throw error;
      setRecovery(conflict ? null : 'retry');
      if (conflict) setExpired(true);
      return null;
    }
  }

  async function checkReceipt() {
    const receipt = await mutation.perform(() =>
      readReceipt(recovery === 'conflict'),
    );
    if (receipt) showReceipt(receipt);
  }

  async function confirm() {
    if (!preview || expired || Date.parse(preview.expiresAt) <= Date.now()) {
      setExpired(true);
      return;
    }
    const body = { previewToken: preview.previewToken };
    const receipt = await mutation.perform(async () => {
      try {
        return await submit({
          ...body,
          operationId: operation.current(body),
        });
      } catch (error) {
        if (error instanceof ContextRequestError && error.status === 401)
          throw error;
        return readReceipt(
          error instanceof ContextRequestError && error.status === 409,
        );
      }
    });
    if (receipt) showReceipt(receipt);
  }

  function changeOpen(value: boolean) {
    if (mutation.pending) return;
    if (!value && onDismiss) {
      if (recovery && onUncertainClose) onUncertainClose();
      else onDismiss();
      return;
    }
    setOpen(value);
    if (value) void loadPreview();
    else {
      setPreview(null);
      setExpired(false);
      setRecovery(null);
      mutation.clearError();
      if (recovery) onUncertainClose?.();
    }
  }

  const needsPreview = expired || (!preview && !mutation.pending);
  const canConfirm =
    !!preview && !expired && (recovery === null || recovery === 'retry');

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {openedByRoute ? null : (
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive-background hover:text-destructive pointer-coarse:min-h-11"
          >
            <Trash2 aria-hidden="true" data-icon="inline-start" />
            {title}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        showCloseButton={!mutation.pending}
        className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col"
        onOpenAutoFocus={() => {
          if (openedByRoute && document.activeElement instanceof HTMLElement)
            opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          if (!openedByRoute) return;
          event.preventDefault();
          if (!document.querySelector('[data-slot="dialog-content"]'))
            opener.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto p-1" tabIndex={0}>
          {preview ? (
            <div className="flex flex-col gap-3">
              {renderPreview(preview)}
              <p className="text-xs text-muted-foreground">
                预览有效至 <DeletionTime value={preview.expiresAt} />
              </p>
            </div>
          ) : null}
        </div>
        {mutation.pending || mutation.error || recovery || expired ? (
          <div className="flex shrink-0 flex-col gap-2">
            {mutation.pending ? (
              <p role="status" className="text-sm">
                正在处理…
              </p>
            ) : null}
            <MutationError message={mutation.error} />
            {recovery ? (
              <p role="status" className="text-sm font-medium">
                删除结果待核对。取得回执后会显示实际清理范围。
              </p>
            ) : expired ? (
              <p role="alert" className="text-sm">
                删除预览已失效，请重新预览。
              </p>
            ) : null}
          </div>
        ) : null}
        <DialogFooter className="shrink-0 flex-row flex-wrap justify-end">
          <Button
            type="button"
            variant="outline"
            disabled={mutation.pending}
            onClick={() => changeOpen(false)}
          >
            {recovery ? '关闭' : '取消'}
          </Button>
          {recovery ? (
            <Button
              type="button"
              variant="outline"
              disabled={mutation.pending}
              onClick={() => void checkReceipt()}
            >
              核对删除结果
            </Button>
          ) : null}
          {canConfirm ? (
            <Button
              type="button"
              variant="destructive"
              disabled={mutation.pending}
              onClick={() => void confirm()}
            >
              {recovery ? '重试确认' : '确认删除'}
            </Button>
          ) : needsPreview && (recovery === null || recovery === 'retry') ? (
            <Button
              type="button"
              disabled={mutation.pending}
              onClick={() => void loadPreview()}
            >
              重新预览
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
