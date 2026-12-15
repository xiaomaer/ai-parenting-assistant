import { useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Child, DataDeletionReceipt, Memory } from '@parenting/contracts';
import { Bookmark } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FieldLabel } from '@/components/ui/field';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { usePageList } from '@/features/children/use-page-data';
import {
  MutationError,
  PageHeader,
  RequestState,
} from '@/features/navigation/page';
import { memoriesChanged, memoryListPath } from './api';
import {
  DeleteMemory,
  DeletionCounts,
  formatMemoryTime,
} from './delete-memory';
import { MemoryEditor } from './memory-editor';

function MemoryList({ child }: { child: Child }) {
  const page = usePageList<Memory>(memoryListPath(child.id), memoriesChanged);
  const [receipt, setReceipt] = useState<DataDeletionReceipt | null>(null);
  const receiptHeading = useRef<HTMLHeadingElement>(null);
  const items = page.items.filter(({ id }) => id !== receipt?.targetId);
  return (
    <section aria-label={`${child.displayName}的记忆`} className="space-y-4">
      {receipt ? (
        <Alert role="status">
          <AlertTitle>
            <h2 ref={receiptHeading} tabIndex={-1}>
              记忆已删除
            </h2>
          </AlertTitle>
          <AlertDescription className="w-full">
            <time dateTime={receipt.completedAt}>
              {formatMemoryTime(receipt.completedAt)}
            </time>
            <DeletionCounts counts={receipt.affected} />
          </AlertDescription>
        </Alert>
      ) : null}
      <RequestState
        loading={page.loading && !page.data}
        error={page.error}
        status={page.status}
        retry={page.reload}
      />
      {page.data && !page.error ? (
        <>
          <Card className="gap-0 py-0">
            <header className="flex items-center justify-between gap-3 border-b px-4 py-3 text-sm sm:px-5">
              <h2 className="font-semibold">已保存的记忆</h2>
              <span className="text-muted-foreground">
                {page.hasMore ? '已显示 ' : ''}
                {items.length} 条
              </span>
            </header>
            <CardContent className="px-4 sm:px-5">
              {items.length ? (
                <ul className="divide-y">
                  {items.map((memory) => (
                    <li
                      key={memory.id}
                      className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 py-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
                    >
                      <span className="grid size-8 place-items-center rounded-lg bg-secondary text-primary">
                        <Bookmark className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm leading-6 wrap-anywhere whitespace-pre-wrap">
                          {memory.text}
                        </p>
                        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>
                            <time dateTime={memory.confirmedAt}>
                              {formatMemoryTime(memory.confirmedAt)}
                            </time>{' '}
                            确认
                          </span>
                          <Link
                            className="text-primary-emphasis underline underline-offset-4 hover:text-foreground"
                            to={`/conversations/${memory.source.conversationId}`}
                          >
                            {memory.sourceState === 'historical'
                              ? '回看来源会话（旧版本）'
                              : '查看来源会话'}
                          </Link>
                        </div>
                      </div>
                      <div className="col-start-2 flex flex-wrap justify-end gap-1 sm:col-start-auto">
                        <MemoryEditor
                          memory={memory}
                          text={memory.text}
                          childName={child.displayName}
                        />
                        <DeleteMemory
                          id={memory.id}
                          onDeleted={(value) => {
                            setReceipt(value);
                            window.dispatchEvent(new Event(memoriesChanged));
                            requestAnimationFrame(() =>
                              receiptHeading.current?.focus(),
                            );
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-5 text-sm text-muted-foreground">
                  这个孩子还没有记忆。可从会话里自己发送的消息保存。
                </p>
              )}
            </CardContent>
          </Card>
          <MutationError message={page.moreError} />
          {page.hasMore ? (
            <Button
              type="button"
              variant="outline"
              disabled={page.pending}
              onClick={() => void page.loadMore()}
            >
              加载更多记忆
            </Button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

export function MemoriesPage() {
  const children = usePageList<Child>(
    '/children',
    'parenting:children-changed',
  );
  const [selected, setSelected] = useState('');
  const child =
    children.items.find(({ id }) => id === selected) ?? children.items[0];
  return (
    <>
      <PageHeader
        title="长期记忆"
        description="按孩子查看和管理已确认的偏好与长期约束。"
        action={
          !children.loading && !children.error && child ? (
            <div className="flex flex-wrap items-center gap-2 self-end sm:gap-3">
              <FieldLabel
                htmlFor="memory-child"
                className="text-muted-foreground"
              >
                选择孩子
              </FieldLabel>
              <NativeSelect
                id="memory-child"
                className="min-w-24 max-w-[min(16rem,65vw)] bg-card pointer-coarse:h-11"
                value={child.id}
                onChange={(event) => setSelected(event.target.value)}
              >
                {children.items.map((row) => (
                  <NativeSelectOption key={row.id} value={row.id}>
                    {row.displayName}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {children.hasMore ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={children.pending}
                  onClick={() => void children.loadMore()}
                >
                  加载更多孩子
                </Button>
              ) : null}
            </div>
          ) : null
        }
      />
      <RequestState
        loading={children.loading}
        error={children.error}
        status={children.status}
        retry={children.reload}
      />
      {!children.loading && !children.error && child ? (
        <>
          <MutationError message={children.moreError} />
          <MemoryList key={child.id} child={child} />
        </>
      ) : null}
      {!children.loading && !children.error && !child ? (
        <div className="flex flex-col items-start gap-3 border-t py-6">
          <p className="text-sm text-muted-foreground">
            创建孩子档案后，可从与该孩子相关的会话保存记忆。
          </p>
          <Button asChild variant="outline">
            <Link to="/children">查看孩子档案</Link>
          </Button>
        </div>
      ) : null}
    </>
  );
}
