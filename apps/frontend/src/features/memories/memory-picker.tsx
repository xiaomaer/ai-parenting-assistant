import { useId, useRef, useState } from 'react';
import type { Memory, MemoryContext } from '@parenting/contracts';
import { Bookmark, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { usePageList } from '@/features/children/use-page-data';
import { MutationError, RequestState } from '@/features/navigation/page';
import { memoriesChanged, memoryListPath } from './api';

export function memoryContext(
  memory: Memory | null,
): MemoryContext | undefined {
  if (memory) return { memoryId: memory.id, expectedVersion: memory.version };
}

function MemoryOptions({
  childId,
  onSelect,
}: {
  childId: string;
  onSelect: (value: Memory) => void;
}) {
  const page = usePageList<Memory>(memoryListPath(childId), memoriesChanged);
  const listId = useId();
  return (
    <div className="min-h-0 space-y-3 overflow-y-auto px-3 py-3 sm:px-4">
      <RequestState
        loading={page.loading}
        error={page.error}
        status={page.status}
        retry={page.reload}
      />
      {!page.loading && !page.error ? (
        <>
          {page.items.length ? (
            <ul className="grid gap-2" aria-label="可选用的记忆">
              {page.items.map((memory) => (
                <li
                  key={memory.id}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-xl border p-2.5 sm:gap-3 sm:p-3"
                >
                  <span className="grid size-7 place-items-center self-start rounded-lg bg-secondary text-primary sm:size-8">
                    <Bookmark className="size-4" aria-hidden="true" />
                  </span>
                  <p
                    id={listId + memory.id}
                    className="text-sm leading-6 wrap-anywhere whitespace-pre-wrap"
                  >
                    {memory.text}
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="text-primary-emphasis pointer-coarse:min-h-11"
                    aria-describedby={listId + memory.id}
                    onClick={() => onSelect(memory)}
                  >
                    选用
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              这个孩子还没有记忆。可从会话里自己发送的消息保存。
            </p>
          )}
          <MutationError message={page.moreError} />
          {page.hasMore ? (
            <Button
              type="button"
              variant="ghost"
              disabled={page.pending}
              onClick={() => void page.loadMore()}
            >
              加载更多记忆
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export function MemoryPicker({
  childId,
  childName,
  value,
  onChange,
  disabled,
}: {
  childId: string;
  childName: string;
  value: Memory | null;
  onChange: (value: Memory | null) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      {value ? (
        <div className="w-full rounded-md border bg-secondary/50 px-3 py-2 text-sm">
          <p className="font-medium text-primary-emphasis">本轮选用的记忆</p>
          <p
            tabIndex={0}
            aria-label="记忆全文"
            className="mt-1 max-h-24 overflow-y-auto leading-6 break-words whitespace-pre-wrap"
          >
            {value.text}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            仅当本轮调用模型生成回答时，才会附带这段文字。
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-1">
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button
              ref={trigger}
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
            >
              <Bookmark aria-hidden="true" />
              {value ? '更换记忆' : '选用记忆'}
            </Button>
          </DialogTrigger>
          <DialogContent
            showCloseButton={false}
            className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col gap-0 rounded-xl p-0 sm:max-w-xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-2 border-b px-4 py-4 sm:px-6">
              <DialogHeader className="min-w-0 gap-1.5 text-left">
                <DialogTitle className="text-xl">选用本轮记忆</DialogTitle>
                <DialogDescription className="wrap-anywhere">
                  {childName} · 每轮可选一条，仅用于本轮回答。
                </DialogDescription>
              </DialogHeader>
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground pointer-coarse:size-11"
                  aria-label="关闭"
                >
                  <X aria-hidden="true" />
                </Button>
              </DialogClose>
            </div>
            <MemoryOptions
              childId={childId}
              onSelect={(memory) => {
                onChange(memory);
                setOpen(false);
              }}
            />
          </DialogContent>
        </Dialog>
        {value ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange(null);
              trigger.current?.focus();
            }}
          >
            移除记忆
          </Button>
        ) : null}
      </div>
    </div>
  );
}
