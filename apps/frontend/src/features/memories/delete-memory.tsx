import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type {
  DataDeletionCounts,
  DataDeletionReceipt,
  MemoryDeletionPreview,
  MemoryDeletionTarget,
} from '@parenting/contracts';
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
import { memoriesApi } from './api';

export function formatMemoryTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function DeletionCounts({ counts }: { counts: DataDeletionCounts }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
      <dt>受影响的会话</dt>
      <dd>{counts.conversations}</dd>
      <dt>停止的运行</dt>
      <dd>{counts.activeRuns}</dd>
      <dt>清理的摘要</dt>
      <dd>{counts.summaries}</dd>
      <dt>清理的行动副本</dt>
      <dd>{counts.actions}</dd>
      <dt>清理的附件关联</dt>
      <dd>{counts.attachments}</dd>
    </dl>
  );
}

export function DeleteMemory({
  id,
  onDeleted,
}: {
  id: string;
  onDeleted: (receipt: DataDeletionReceipt) => void;
}) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<MemoryDeletionPreview | null>(null);
  const [expired, setExpired] = useState(false);
  const mutation = useMutation();
  const operation = useRef(createOperation());
  const target: MemoryDeletionTarget = { targetType: 'memory', targetId: id };

  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(preview.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [preview]);

  async function loadPreview() {
    const result = await mutation.perform(() =>
      memoriesApi.previewDeletion(target),
    );
    if (result) {
      setPreview(result);
      setExpired(false);
    }
  }

  async function confirm() {
    if (!preview || expired || Date.parse(preview.expiresAt) <= Date.now()) {
      setExpired(true);
      return;
    }
    const body = { ...target, previewToken: preview.previewToken };
    const receipt = await mutation.perform(async () => {
      try {
        return await memoriesApi.confirmDeletion({
          ...body,
          operationId: operation.current(body),
        });
      } catch (error) {
        if (error instanceof ContextRequestError && error.status === 409)
          setExpired(true);
        throw error;
      }
    });
    if (receipt) {
      setOpen(false);
      onDeleted(receipt);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (mutation.pending) return;
        if (value) {
          setOpen(true);
          void loadPreview();
        } else {
          setOpen(false);
          setPreview(null);
          setExpired(false);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-destructive hover:bg-destructive-background hover:text-destructive pointer-coarse:min-h-11"
        >
          <Trash2 aria-hidden="true" />
          删除
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>删除记忆</DialogTitle>
          <DialogDescription>
            确认前请核对记忆正文和受影响的范围。
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-3 overflow-y-auto p-1">
          {preview ? (
            <>
              <p className="text-sm font-medium break-words">
                孩子 · {preview.child.displayName}
              </p>
              <p className="rounded-md border px-3 py-2 text-sm break-words whitespace-pre-wrap">
                {preview.memoryText}
              </p>
              <DeletionCounts counts={preview.affected} />
              <p className="text-sm text-muted-foreground">
                原聊天仍可回看。这个孩子的旧聊天将退出后续回答的上下文，继续对话时可重新说明背景。
              </p>
              <p className="text-xs text-muted-foreground">
                预览有效至{' '}
                <time dateTime={preview.expiresAt}>
                  {formatMemoryTime(preview.expiresAt)}
                </time>
              </p>
            </>
          ) : null}
          {mutation.pending && !preview ? (
            <p role="status">正在读取影响范围…</p>
          ) : null}
          <MutationError message={mutation.error} />
          {expired ? (
            <p role="alert" className="text-sm">
              请重新预览并核对影响范围。
            </p>
          ) : null}
        </div>
        <DialogFooter className="shrink-0 flex-row flex-wrap justify-end">
          <Button
            type="button"
            variant="outline"
            disabled={mutation.pending}
            onClick={() => {
              setOpen(false);
              setPreview(null);
              setExpired(false);
            }}
          >
            取消
          </Button>
          {expired || (!preview && !mutation.pending) ? (
            <Button
              type="button"
              disabled={mutation.pending}
              onClick={() => void loadPreview()}
            >
              重新预览
            </Button>
          ) : (
            <Button
              type="button"
              variant="destructive"
              disabled={!preview || mutation.pending || expired}
              onClick={() => void confirm()}
            >
              确认删除
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
