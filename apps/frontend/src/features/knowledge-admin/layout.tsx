import { useEffect } from 'react';
import { FeedbackAlert } from '@/components/feedback-alert';
import { usePageData } from '@/features/children/use-page-data';
import { cn } from '@/lib/utils';
import { NavLink, Outlet } from 'react-router';
import { adminBase } from './api';
import { AdminNotice, PageState } from './ui';

export function KnowledgeAdminLayout() {
  const access = usePageData<{ allowed: boolean; knowledgeEnabled: boolean }>(
    `${adminBase}/access`,
  );
  useEffect(() => {
    if (access.data?.allowed) {
      document.title = '知识库管理 · AI 养育助手';
      document
        .querySelector<HTMLElement>('main h1')
        ?.focus({ preventScroll: true });
    }
  }, [access.data?.allowed]);
  if (access.loading || access.error) return <PageState {...access} />;
  if (!access.data?.allowed)
    return (
      <FeedbackAlert type="error" title="没有管理权限">
        当前账号未配置为知识库管理员。请由维护者在服务端配置管理账号 ID。
      </FeedbackAlert>
    );
  return (
    <div className="flex min-w-0 flex-col gap-7">
      <header className="flex flex-col gap-2">
        <h1 tabIndex={-1} className="text-2xl font-semibold">
          知识库管理
        </h1>
        <p className="text-sm text-muted-foreground">
          个人维护 · 导入、索引与问答资格分别核验
        </p>
      </header>
      <nav aria-label="知识库管理" className="flex flex-wrap gap-4">
        {[
          ['', '资料库'],
          ['/import', '新增 / 导入'],
          ['/jobs', '操作记录'],
          ['/test', '检索测试'],
        ].map(([path, label]) => (
          <NavLink
            key={path}
            end
            to={`/admin/knowledge${path}`}
            className={({ isActive }) =>
              cn(
                'rounded-sm text-sm underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring',
                isActive
                  ? 'font-medium text-primary underline'
                  : 'text-muted-foreground',
              )
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
      {!access.data.knowledgeEnabled ? (
        <AdminNotice title="知识服务当前未启用">
          可检查和维护获准资料；建立索引与检索测试需要先配置知识服务。
        </AdminNotice>
      ) : null}
      <Outlet />
    </div>
  );
}
