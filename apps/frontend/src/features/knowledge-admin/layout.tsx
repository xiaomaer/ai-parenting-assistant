import { useEffect } from 'react';
import { ArrowLeft, BookMarked, LibraryBig, ScanSearch } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router';
import { Brand } from '@/components/brand';
import { FeedbackAlert } from '@/components/feedback-alert';
import { Button } from '@/components/ui/button';
import { usePageData } from '@/features/children/use-page-data';
import { adminBase } from './api';
import { AdminNotice, PageState } from './ui';

const navigation = [
  ['', '资料库', LibraryBig],
  ['/features', '精选知识', BookMarked],
  ['/test', '检索测试', ScanSearch],
] as const;

export function KnowledgeAdminLayout() {
  const { pathname } = useLocation();
  const access = usePageData<{ allowed: boolean; knowledgeEnabled: boolean }>(
    `${adminBase}/access`,
  );
  const allowed =
    !access.loading && !access.error && access.data?.allowed === true;
  const section = pathname.split('/')[3];
  const current =
    !section || section === 'sources' || section === 'import'
      ? ''
      : `/${section}`;
  useEffect(() => {
    document.title = '知识库管理 · AI 养育助手';
    document
      .querySelector<HTMLElement>('main h1')
      ?.focus({ preventScroll: true });
  }, [allowed, pathname]);
  return (
    <div className="min-h-svh bg-app-background">
      <header className="border-b bg-card">
        <div className="mx-auto grid max-w-7xl grid-cols-[1fr_auto] items-center gap-y-1 px-4 pt-3 sm:px-8 lg:h-[74px] lg:grid-cols-[1fr_auto_1fr] lg:pt-0">
          <div className="flex items-center gap-3">
            <Brand />
            <span className="hidden border-l pl-3 text-sm font-medium text-muted-foreground min-[380px]:block">
              知识库管理
            </span>
          </div>
          {allowed ? (
            <nav
              aria-label="知识库管理"
              className="order-last col-span-2 flex h-12 justify-around gap-2 lg:order-none lg:col-span-1 lg:h-full lg:gap-9"
            >
              {navigation.map(([path, label, Icon]) => (
                <Link
                  key={path}
                  to={adminBase + path}
                  aria-current={current === path ? 'page' : undefined}
                  className="flex items-center gap-1 border-b-[3px] border-transparent pt-[3px] text-sm font-medium text-muted-foreground hover:text-primary-emphasis aria-[current=page]:border-primary aria-[current=page]:text-primary-emphasis sm:gap-2 lg:px-1 lg:text-[15px]"
                >
                  <Icon aria-hidden className="size-4 lg:size-[18px]" />
                  {label}
                </Link>
              ))}
            </nav>
          ) : null}
          <div className="col-start-2 justify-self-end lg:col-start-3">
            <Button asChild variant="ghost" size="sm">
              <Link to="/ask">
                <ArrowLeft aria-hidden />
                返回提问
              </Link>
            </Button>
          </div>
        </div>
      </header>
      <main
        id="main-content"
        className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-5 px-4 py-6 sm:px-8 sm:py-8 [overflow-wrap:anywhere]"
      >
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
