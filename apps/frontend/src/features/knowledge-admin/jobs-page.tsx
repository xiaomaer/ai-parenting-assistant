import { FeedbackAlert } from '@/components/feedback-alert';
import { ChevronDown, Info, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useMutation, usePageList } from '@/features/children/use-page-data';
import type { KnowledgeJob, KnowledgeOperation } from '@parenting/contracts';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { adminApi, adminBase, adminChanged, refreshAdmin } from './api';
import { sourcePath } from './source-ui';
import { PageHeading, PageState, heading, panel, Status } from './ui';
const statusLabels: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
  checking: '核对来源',
  embedding: '外部向量处理',
  committing: '最终核验与写入',
};
const failureLabels: Record<string, string> = {
  INDEX_UPSTREAM_FAILED: '索引服务请求失败',
  WORKER_INTERRUPTED: '服务中断，需重试',
  INDEX_INTERRUPTED: '索引中断，需重试',
  EMBEDDING_INPUT_TOO_LONG: '向量输入过长',
  KNOWLEDGE_RATE_LIMITED: '已达到请求限额',
};
const operationLabels: Record<string, string> = {
  import: '导入版本',
  withdraw: '撤下资料',
  'index-queued': '创建索引任务',
  'index-completed': '索引完成',
  'index-failed': '索引失败',
  'index-cancelled': '取消索引',
};

export function KnowledgeJobsPage() {
  const jobs = usePageList<KnowledgeJob>(`${adminBase}/jobs`, adminChanged);
  const operations = usePageList<KnowledgeOperation>(
    `${adminBase}/operations`,
    adminChanged,
  );
  const action = useMutation();
  const active = jobs.items.some((job) =>
    ['queued', 'running'].includes(job.status),
  );
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (!document.hidden) {
        jobs.reload();
        operations.reload();
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [active, jobs.reload, operations.reload]);
  const jobColumns = 'lg:grid-cols-[1.2fr_1.45fr_.85fr_1.15fr_1.3fr_7rem]';
  const logColumns = 'lg:grid-cols-[1.2fr_1fr_1fr_1fr_1.2fr]';
  const header =
    'hidden border-y bg-app-background px-6 py-3 text-[13px] font-medium text-muted-foreground lg:grid lg:gap-4';
  const row =
    'grid grid-cols-[minmax(0,1fr)_minmax(0,45%)] items-center gap-x-3 gap-y-2 border-b px-4 py-3 text-sm max-lg:[&>*:nth-child(even)]:text-right lg:gap-4 lg:px-6';
  const subhead =
    'flex items-center justify-between gap-2 p-4 max-lg:border-b sm:px-6';
  return (
    <section>
      <PageHeading title="操作记录">
        <Button
          variant="outline"
          onClick={() => {
            jobs.reload();
            operations.reload();
          }}
        >
          <RefreshCw aria-hidden />
          刷新记录
        </Button>
      </PageHeading>
      <section className={panel}>
        <div className={subhead}>
          <h2 className={heading}>索引任务</h2>
          {active && (
            <span className="flex items-center gap-2 text-[13px] text-success">
              <span className="size-1.5 rounded-full bg-current" />
              自动刷新中
            </span>
          )}
        </div>
        <div aria-hidden className={`${header} ${jobColumns}`}>
          <span>来源编号</span>
          <span>创建时间</span>
          <span>任务状态</span>
          <span>当前阶段 / 异常</span>
          <span>片段进度</span>
          <span className="text-right">操作</span>
        </div>
        <ListState list={jobs} label="索引任务" />
        {jobs.items.map((job) => {
          const running = ['queued', 'running'].includes(job.status);
          const failed = ['failed', 'interrupted'].includes(job.status);
          const complete = job.status === 'completed';
          const tone = failed
            ? 'error'
            : complete
              ? 'success'
              : running
                ? 'active'
                : 'neutral';
          return (
            <article
              key={job.id}
              className={`${row} ${jobColumns} lg:min-h-[58px]`}
            >
              <Link
                className="font-medium text-primary-emphasis hover:underline"
                to={sourcePath(job.sourceId)}
              >
                {job.sourceId}
              </Link>
              <div className="justify-self-end lg:order-3 lg:justify-self-start">
                <Status tone={tone}>
                  {statusLabels[job.status] ?? job.status}
                </Status>
              </div>
              <Timestamp value={job.createdAt} />
              <div
                className={`text-[13px] lg:order-4 ${failed ? 'text-destructive' : ''}`}
              >
                {job.errorCode ? (
                  <details>
                    <summary className="cursor-pointer">
                      {failureLabels[job.errorCode] ?? '查看失败分类'}
                    </summary>
                    <code className="text-xs">{job.errorCode}</code>
                  </details>
                ) : (
                  (statusLabels[job.stage] ?? job.stage)
                )}
              </div>
              <div className="flex items-center gap-2 text-[13px] tabular-nums lg:order-5">
                <div
                  aria-hidden
                  className="h-1.5 w-1/2 overflow-hidden rounded-full bg-muted sm:w-2/3"
                >
                  <div
                    className={`h-full rounded-full ${failed ? 'bg-destructive' : complete ? 'bg-success' : 'bg-primary'}`}
                    style={{
                      width: job.total
                        ? (job.completed / job.total) * 100 + '%'
                        : '0%',
                    }}
                  />
                </div>
                <span className="whitespace-nowrap">
                  <span className="sr-only">已完成片段</span>
                  {job.completed} / {job.total}
                </span>
              </div>
              <button
                type="button"
                className="cursor-pointer justify-self-end font-medium text-primary-emphasis hover:underline disabled:opacity-50 lg:order-6"
                disabled={action.pending}
                onClick={() =>
                  void action.perform(async () => {
                    if (running) await adminApi.cancel(job.id);
                    else await adminApi.index(job.sourceId, job.sourceHash);
                    refreshAdmin();
                    return true;
                  })
                }
              >
                {running
                  ? '取消任务'
                  : complete
                    ? '再次检查索引'
                    : '重试此版本'}
              </button>
            </article>
          );
        })}
        {action.error && (
          <FeedbackAlert type="error" title="操作未完成">
            {action.error}
          </FeedbackAlert>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[13px] text-muted-foreground sm:px-6">
          <p className="flex items-start gap-2 py-1">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            取消无法撤回已发出的请求。重试可能重复消耗额度。
          </p>
          <More list={jobs} label="加载更多任务" />
        </div>
      </section>
      <section className={`${panel} mt-5`}>
        <div className={subhead}>
          <h2 className={heading}>操作明细</h2>
          <span className="text-[13px] text-muted-foreground">北京时间</span>
        </div>
        <div aria-hidden className={`${header} ${logColumns}`}>
          <span>操作时间</span>
          <span>操作类型</span>
          <span>来源编号</span>
          <span>操作账号</span>
          <span>原因</span>
        </div>
        <ListState list={operations} label="操作记录" />
        {operations.items.map((entry) => (
          <article
            key={entry.id}
            className={`${row} ${logColumns} lg:min-h-[52px]`}
          >
            <Timestamp value={entry.createdAt} />
            <span>{operationLabels[entry.action] ?? entry.action}</span>
            <Link
              className="font-medium text-primary-emphasis hover:underline"
              to={sourcePath(entry.sourceId)}
            >
              {entry.sourceId}
            </Link>
            <span className="max-lg:max-w-36">
              <span className="sr-only">操作账号</span>
              {entry.accountId}
            </span>
            <span
              className={`col-span-full text-[13px] text-muted-foreground lg:col-auto ${entry.reason ? '' : 'max-lg:hidden'}`}
            >
              {entry.reason || <span className="hidden lg:inline">—</span>}
            </span>
          </article>
        ))}
        {operations.items.length > 0 && (
          <div className="flex min-h-12 items-center justify-between px-4 py-2 text-[13px] text-muted-foreground sm:px-6">
            已显示 {operations.items.length} 条记录
            <More list={operations} label="加载更多操作" />
          </div>
        )}
      </section>
    </section>
  );
}

function Timestamp({ value }: { value: string }) {
  return (
    <time
      dateTime={value}
      className="tabular-nums max-lg:text-xs max-lg:text-muted-foreground"
    >
      {new Date(value).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' })}
    </time>
  );
}

type ListProps = { list: ReturnType<typeof usePageList>; label: string };

function ListState({ list, label }: ListProps) {
  if (list.error || !list.items.length)
    return (
      <div className="p-5 text-sm text-muted-foreground">
        <PageState {...list} />
        {!list.error && !list.loading && <p>暂无{label}。</p>}
      </div>
    );
  return list.moreError ? (
    <p role="alert" className="p-4 text-destructive">
      {list.moreError}
    </p>
  ) : null;
}

function More({ list, label }: ListProps) {
  return list.hasMore ? (
    <div className="ml-auto">
      <Button
        variant="ghost"
        disabled={list.pending}
        onClick={() => void list.loadMore()}
      >
        {label}
        <ChevronDown aria-hidden />
      </Button>
    </div>
  ) : null;
}
