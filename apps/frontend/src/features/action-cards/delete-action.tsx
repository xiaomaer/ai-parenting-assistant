import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type {
  ActionDeletionCounts,
  ActionDeletionPreview,
  ActionDeletionTarget,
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
import { MutationError, PageHeader } from '@/features/navigation/page';
import { ContextRequestError, createOperation } from '@/lib/context-api';
import { actionsApi, type ActionDeletionReceipt } from './api';

function DeletionTime({ value }: { value: string }) {
  return (
    <time dateTime={value}>
      {new Date(value).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        dateStyle: 'medium',
        timeStyle: 'short',
      })}
    </time>
  );
}

function DeletionImpact({ counts }: { counts: ActionDeletionCounts }) {
  const entries = [
    ['目标行动', counts.actions > 0 ? 1 : 0],
    ['派生行动', Math.max(0, counts.actions - 1)],
    ['尝试反馈', counts.feedbacks],
    ['附件关联', counts.attachments],
    ['受影响的会话', counts.conversations],
    ['会话摘要', counts.summaries],
    ['停止的运行', counts.activeRuns],
  ] as const;
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
      {entries.map(([label, count]) => (
        <div key={label} className="contents">
          <dt>{label}</dt>
          <dd>{count}</dd>
        </div>
      ))}
    </dl>
  );
}

function historyNotice(resetsChatContext: boolean) {
  return resetsChatContext
    ? '原聊天仍可回看。受影响的旧聊天将退出后续回答的上下文，继续对话时可重新说明背景。'
    : '原聊天仍可回看，后续回答继续沿用当前会话上下文。';
}

export function DeletedActionReceipt({
  receipt,
}: {
  receipt: ActionDeletionReceipt;
}) {
  const view = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      view.current?.querySelector('h1')?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div ref={view}>
      <PageHeader
        title="行动已删除"
        back={{ to: '/actions', label: '我的行动' }}
      />
      <section
        aria-label="删除回执"
        className="flex max-w-lg flex-col gap-4 rounded-lg border p-4 sm:p-6"
      >
        <h2 className="font-display text-lg font-medium">删除回执</h2>
        <p className="text-sm text-muted-foreground">
          完成时间 · <DeletionTime value={receipt.completedAt} />
        </p>
        <DeletionImpact counts={receipt.affected} />
        <p className="text-sm text-muted-foreground">
          {historyNotice(receipt.affected.conversations > 0)}
        </p>
      </section>
    </div>
  );
}

type Recovery = 'unknown' | 'conflict' | 'retry';

export function DeleteAction({
  id,
  onDeleted,
}: {
  id: string;
  onDeleted: (receipt: ActionDeletionReceipt) => void;
}) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<ActionDeletionPreview | null>(null);
  const [expired, setExpired] = useState(false);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const mutation = useMutation();
  const operation = useRef(createOperation());
  const target: ActionDeletionTarget = { targetType: 'action', targetId: id };

  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(preview.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [preview]);

  async function loadPreview() {
    const needsReceipt = recovery !== null || expired;
    setPreview(null);
    setExpired(false);
    setRecovery(null);
    const result = await mutation.perform(async () => {
      try {
        return await actionsApi.previewDeletion(target);
      } catch (error) {
        if (
          needsReceipt ||
          (error instanceof ContextRequestError && error.status === 404)
        ) {
          const receipt = await readReceipt(false);
          if (receipt) return receipt;
        }
        throw error;
      }
    });
    if (result && 'operationId' in result) onDeleted(result);
    else if (result) {
      setPreview(result);
      setRecovery(null);
    }
  }

  async function readReceipt(conflict: boolean) {
    setRecovery(conflict ? 'conflict' : 'unknown');
    try {
      return await actionsApi.deletionReceipt(id);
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
    if (receipt) onDeleted(receipt);
  }

  async function confirm() {
    if (!preview || expired || Date.parse(preview.expiresAt) <= Date.now()) {
      setExpired(true);
      return;
    }
    const body = { ...target, previewToken: preview.previewToken };
    const receipt = await mutation.perform(async () => {
      try {
        return await actionsApi.confirmDeletion({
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
    if (receipt) onDeleted(receipt);
  }

  function changeOpen(value: boolean) {
    if (mutation.pending) return;
    setOpen(value);
    if (value) void loadPreview();
    else {
      setPreview(null);
      setExpired(false);
      setRecovery(null);
      mutation.clearError();
    }
  }

  const needsPreview = expired || (!preview && !mutation.pending);
  const canConfirm =
    !!preview && !expired && (recovery === null || recovery === 'retry');

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-destructive hover:bg-destructive-background hover:text-destructive pointer-coarse:min-h-11"
        >
          <Trash2 aria-hidden="true" />
          删除行动
        </Button>
      </DialogTrigger>
      <DialogContent
        showCloseButton={!mutation.pending}
        className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col"
      >
        <DialogHeader>
          <DialogTitle>删除行动</DialogTitle>
          <DialogDescription>
            确认前请核对行动和受影响的范围。
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-3 overflow-y-auto p-1" tabIndex={0}>
          {preview ? (
            <>
              <p className="break-words text-sm font-medium">
                {preview.action.title}
              </p>
              <p className="break-words text-sm text-muted-foreground">
                {preview.action.subjectName}
                {preview.action.sourceState === 'needs_review'
                  ? ' · 来源待复核'
                  : preview.action.sourceState === 'unavailable'
                    ? ' · 暂时无法核验来源'
                    : ''}
              </p>
              <DeletionImpact counts={preview.affected} />
              <p className="text-sm text-muted-foreground">
                {historyNotice(preview.resetsChatContext)}
              </p>
              <p className="text-xs text-muted-foreground">
                预览有效至 <DeletionTime value={preview.expiresAt} />
              </p>
            </>
          ) : null}
        </div>
        {mutation.pending || mutation.error || recovery || expired ? (
          <div className="shrink-0 space-y-2">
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
