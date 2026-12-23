import { useNavigate, useSearchParams } from 'react-router';
import type { Child } from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { useActionWorkspace } from '@/features/action-cards/workspace';
import { MutationError, RequestState } from '@/features/navigation/page';
import { AuroraOrb } from './aurora-orb';
import { useInitialQuestion } from './initial-question';
import { NewQuestion } from './new-question';
import { useMutation, usePageData, usePageList } from './use-page-data';

export function AskPage() {
  const { deletedChildren } = useActionWorkspace();
  const children = usePageList<Child>(
    '/children',
    'parenting:children-changed',
  );
  const [params, setParams] = useSearchParams();
  const selected = params.get('child') ?? '';
  const items = children.items.filter(
    (child) => !deletedChildren.has(child.id),
  );
  const outsideList =
    !!selected &&
    !!children.data &&
    !items.some((child) => child.id === selected);
  const selectedChild = usePageData<Child>(
    outsideList ? `/children/${encodeURIComponent(selected)}` : null,
    'parenting:children-changed',
  );
  const mutation = useMutation();
  const navigate = useNavigate();
  const { setInitialQuestion } = useInitialQuestion();
  const error = children.error || selectedChild.error;
  const loading = children.loading || selectedChild.loading;
  const fromDetail =
    !selectedChild.error && !deletedChildren.has(selected)
      ? selectedChild.data
      : null;
  const options =
    fromDetail && !items.some((child) => child.id === fromDetail.id)
      ? [fromDetail, ...items]
      : items;
  const ready = !!children.data && (!outsideList || !!fromDetail);
  return (
    <div>
      <header className="mb-7 text-center sm:mb-8 xl:mb-9">
        <AuroraOrb />
        <p className="mb-3 text-xs tracking-[0.15em] text-primary sm:mb-3.5 sm:tracking-[0.2em]">
          陪伴，也需要被支持
        </p>
        <h1
          tabIndex={-1}
          className="font-display text-[28px] leading-[1.6] font-medium tracking-wide outline-none sm:text-[32px] sm:leading-normal xl:text-[38px]"
        >
          今天，想和孩子
          <span className="block" />
          靠近一点吗？
        </h1>
        <p className="mt-3 text-xs leading-7 text-muted-foreground sm:mt-3.5 sm:text-sm">
          从一个养育小问题开始，给陪伴多一点从容。
        </p>
      </header>
      <RequestState
        loading={loading}
        error={error}
        status={selectedChild.status ?? children.status}
        retry={() => {
          children.reload();
          selectedChild.reload();
        }}
      />
      {selectedChild.error ? (
        <div className="mt-5">
          <Button
            variant="outline"
            onClick={() => {
              void setParams({});
            }}
          >
            改用临时对象
          </Button>
        </div>
      ) : null}
      {ready ? (
        <>
          {mutation.error ? (
            <div className="mb-6 flex flex-col items-start gap-3">
              <MutationError message={mutation.error} />
              <Button
                variant="outline"
                disabled={mutation.pending || loading}
                onClick={() => {
                  children.reload();
                  selectedChild.reload();
                }}
              >
                重新加载档案
              </Button>
            </div>
          ) : null}
          <NewQuestion
            children={options}
            selected={selected}
            onSelect={(id) => {
              void setParams(id ? { child: id } : {}, { replace: true });
            }}
            pending={mutation.pending || loading}
            perform={mutation.perform}
            onCreated={(row, memory, discoveryRef) => {
              setInitialQuestion({
                conversationId: row.id,
                childId: row.childId,
                ...(memory ? { memory } : {}),
                ...(discoveryRef && { discoveryRef }),
              });
              window.dispatchEvent(
                new Event('parenting:conversations-changed'),
              );
              void navigate(`/conversations/${row.id}`, {
                replace: true,
                state: { sendInitial: true },
              });
            }}
          />
          <MutationError message={children.moreError} />
          {children.hasMore ? (
            <div className="mt-6">
              <Button
                variant="ghost"
                disabled={children.pending}
                onClick={() => {
                  void children.loadMore();
                }}
              >
                加载更多可选档案
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      <p className="mt-10 flex items-center justify-center gap-2 text-center text-[11px] tracking-wide text-muted-foreground sm:mt-12">
        <span aria-hidden="true" className="h-px w-5 shrink-0 bg-border" />
        不必一次做好所有事，先从这一刻开始。
        <span aria-hidden="true" className="h-px w-5 shrink-0 bg-border" />
      </p>
    </div>
  );
}
