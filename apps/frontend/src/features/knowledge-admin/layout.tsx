import { useEffect } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router';
import { Brand } from '@/components/brand';
import { FeedbackAlert } from '@/components/feedback-alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { usePageData } from '@/features/children/use-page-data';
import { adminBase } from './api';
import { AdminNotice, PageState } from './ui';

const navigation = [
  ['', '资料库'],
  ['/import', '新增 / 导入'],
  ['/jobs', '操作记录'],
  ['/test', '检索测试'],
];

export function KnowledgeAdminLayout() {
  const { pathname } = useLocation();
  const access = usePageData<{ allowed: boolean; knowledgeEnabled: boolean }>(
    `${adminBase}/access`,
  );
  const allowed =
    !access.loading && !access.error && access.data?.allowed === true;
  const section = pathname.split('/')[3];
  const current = !section || section === 'sources' ? '' : `/${section}`;
  useEffect(() => {
    document.title = '知识库管理 · AI 养育助手';
    document
      .querySelector<HTMLElement>('main h1')
      ?.focus({ preventScroll: true });
  }, [allowed, pathname]);
  return (
    <div className="min-h-svh bg-app-background">
      <header className="border-b bg-card">
        <div className="mx-auto w-full max-w-7xl px-4 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <Brand />
            <Button asChild variant="ghost" size="sm">
              <Link to="/ask">
                <ArrowLeft aria-hidden="true" data-icon="inline-start" />
                返回提问
              </Link>
            </Button>
          </div>
          {allowed ? (
            <nav
              aria-label="知识库管理"
              className="grid grid-cols-2 gap-2 pb-4 sm:flex sm:flex-wrap"
            >
              {navigation.map(([path, label]) => (
                <Link
                  key={path}
                  to={`/admin/knowledge${path}`}
                  aria-current={current === path ? 'page' : undefined}
                  className={buttonVariants({
                    variant: current === path ? 'secondary' : 'ghost',
                    size: 'sm',
                  })}
                >
                  {label}
                </Link>
              ))}
            </nav>
          ) : null}
        </div>
      </header>
      <main
        id="main-content"
        className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-7 px-4 py-6 sm:px-8 sm:py-8"
      >
        <div className="flex flex-col gap-2">
          <h1 tabIndex={-1} className="text-2xl font-semibold">
            知识库管理
          </h1>
          <p className="text-sm text-muted-foreground">
            维护资料、查看索引进度，验证检索结果。
          </p>
        </div>
        {access.loading || access.error ? (
          <PageState {...access} />
        ) : !allowed ? (
          <FeedbackAlert type="error" title="没有管理权限">
            当前账号未配置为知识库管理员。请联系维护者开通权限。
          </FeedbackAlert>
        ) : (
          <>
            {!access.data?.knowledgeEnabled ? (
              <AdminNotice title="知识服务当前未启用">
                可检查和维护获准资料；建立索引与检索测试需要先配置知识服务。
              </AdminNotice>
            ) : null}
            <Outlet />
          </>
        )}
      </main>
    </div>
  );
}
