import { FeedbackAlert } from '@/components/feedback-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useMutation, usePageList } from '@/features/children/use-page-data';
import type { KnowledgeJob, KnowledgeOperation } from '@parenting/contracts';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { adminApi, adminBase, adminChanged, refreshAdmin } from './api';
import { PageState } from './ui';
const statusLabels: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '服务中断，需显式重试',
  checking: '核对来源',
  embedding: '外部向量处理',
  committing: '最终核验与写入',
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
  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium">索引任务</h2>
        <Button
          variant="outline"
          onClick={() => {
            jobs.reload();
            operations.reload();
          }}
        >
          刷新记录
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        记录实际完成片段数。取消无法撤回已发出的外部请求；重试可能重复消耗未完成请求的额度。
      </p>
      <PageState {...jobs} />
      {!jobs.loading && !jobs.error && !jobs.items.length ? (
        <p>暂无索引任务。</p>
      ) : null}
      {jobs.items.map((job) => (
        <article key={job.id} className="flex flex-col gap-3 border-b pb-4">
          <div className="flex flex-wrap justify-between gap-3">
            <Link
              className="break-all text-primary"
              to={`/admin/knowledge/sources/${job.sourceId}`}
            >
              {job.sourceId}
            </Link>
            <Badge variant="secondary">
              {statusLabels[job.status] ?? job.status}
            </Badge>
          </div>
          <p className="text-sm">
            {statusLabels[job.stage] ?? job.stage} · 已完成 {job.completed} /{' '}
            {job.total} 个片段
          </p>
          {job.errorCode ? (
            <p className="break-all text-sm">失败分类：{job.errorCode}</p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {['queued', 'running'].includes(job.status) ? (
              <Button
                disabled={action.pending}
                variant="outline"
                onClick={() => {
                  void action.perform(async () => {
                    await adminApi.cancel(job.id);
                    refreshAdmin();
                    return true;
                  });
                }}
              >
                取消任务
              </Button>
            ) : (
              <Button
                disabled={action.pending}
                variant="outline"
                onClick={() => {
                  void action.perform(async () => {
                    await adminApi.index(job.sourceId, job.sourceHash);
                    refreshAdmin();
                    return true;
                  });
                }}
              >
                {job.status === 'completed' ? '再次检查索引' : '显式重试此版本'}
              </Button>
            )}
          </div>
        </article>
      ))}
      {jobs.hasMore ? (
        <Button
          variant="outline"
          disabled={jobs.pending}
          onClick={() => void jobs.loadMore()}
        >
          加载更多任务
        </Button>
      ) : null}
      {action.error ? (
        <FeedbackAlert type="error" title="操作未完成">
          {action.error}
        </FeedbackAlert>
      ) : null}
      <h2 className="text-lg font-medium">操作记录</h2>
      <PageState {...operations} />
      {operations.items.map((row) => (
        <p key={row.id} className="break-all text-sm">
          {new Date(row.createdAt).toLocaleString('zh-CN', {
            timeZone: 'Asia/Shanghai',
          })}{' '}
          · {operationLabels[row.action] ?? row.action} · {row.sourceId}
          <br />
          <span className="text-xs text-muted-foreground">
            操作账号：{row.accountId}
            {row.reason ? `；原因：${row.reason}` : ''}
          </span>
        </p>
      ))}
      {operations.hasMore ? (
        <Button
          variant="outline"
          disabled={operations.pending}
          onClick={() => void operations.loadMore()}
        >
          加载更多操作
        </Button>
      ) : null}
    </section>
  );
}
