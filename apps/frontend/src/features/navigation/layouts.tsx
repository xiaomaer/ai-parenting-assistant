import { ActionWorkspaceProvider } from '@/features/action-cards/workspace';
import { Fragment, useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { Brand } from '@/components/brand';
import { FeedbackAlert } from '@/components/feedback-alert';
import { Button } from '@/components/ui/button';
import { GrowthIllustration } from '@/features/auth/growth-illustration';
import { useAccount } from '@/features/auth/auth-context';
import { childDeleted } from '@/features/children/child-events';
import type { InitialQuestion } from '@/features/children/initial-question';
import { safeReturnTo } from '@/lib/routes';
import { AppSidebar } from './app-sidebar';

function AccountGate() {
  const auth = useAccount();
  return (
    <div className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-5 px-6">
      <Brand />
      {auth.unavailable ? (
        <FeedbackAlert type="error" title="暂时无法确认登录状态">
          请确认服务可用后重试。
        </FeedbackAlert>
      ) : (
        <p role="status">正在确认登录状态…</p>
      )}
      {auth.unavailable ? (
        <div>
          <Button variant="outline" onClick={auth.retry}>
            重新加载
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function RouteFocus() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    document
      .querySelector<HTMLElement>('main h1')
      ?.focus({ preventScroll: true });
    const title = document.querySelector('main h1')?.textContent;
    document.title = title ? `${title} · AI 养育助手` : 'AI 养育助手';
  }, [pathname]);
  return null;
}

export function AccountLayout() {
  const auth = useAccount();
  const location = useLocation();
  if (auth.loading || auth.unavailable) return <AccountGate />;
  if (!auth.user)
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  return (
    <Fragment key={auth.user.id}>
      <Outlet />
      <RouteFocus />
    </Fragment>
  );
}

export function ProtectedLayout() {
  const auth = useAccount();
  const location = useLocation();
  // 首问交接只保留在当前登录页面中，刷新或退出后需手动发送。
  const [initialQuestion, setInitialQuestion] =
    useState<InitialQuestion | null>(null);
  useEffect(() => {
    const discard = (event: Event) => {
      const { detail: id } = event as CustomEvent<string>;
      setInitialQuestion((question) =>
        question?.childId === id ? null : question,
      );
    };

    window.addEventListener(childDeleted, discard);
    return () => window.removeEventListener(childDeleted, discard);
  }, []);
  const asking = location.pathname === '/ask';
  const chatting = /^\/conversations\/[^/]+$/.test(location.pathname);
  const discovering = location.pathname === '/discover';
  return (
    <ActionWorkspaceProvider>
      <div
        className={`aurora-app lg:grid lg:grid-cols-[280px_minmax(0,1fr)] ${chatting ? 'h-dvh overflow-hidden' : 'min-h-svh'}`}
      >
        <AppSidebar
          accountInitial={auth.user?.email.charAt(0).toUpperCase() ?? ''}
        />
        <div
          className={`flex min-w-0 flex-col ${chatting ? 'h-[calc(100dvh-69px)] min-h-0 lg:h-dvh' : 'min-h-[calc(100svh-69px)] lg:min-h-svh'}`}
        >
          <main
            id="main-content"
            className={`mx-auto w-full min-w-0 flex-1 ${chatting ? 'flex min-h-0 flex-col' : asking ? 'max-w-[824px] px-5 pt-2 pb-10 sm:px-8 sm:pt-4 xl:pt-7' : discovering ? 'max-w-[1184px] px-4 py-6 sm:px-8 sm:py-10 lg:px-10 xl:px-16' : 'max-w-5xl px-5 py-10 sm:px-10 sm:py-16'}`}
          >
            <Outlet context={{ initialQuestion, setInitialQuestion }} />
          </main>
          {!chatting ? (
            <footer className="mx-5 flex flex-wrap items-center justify-center gap-3 border-t py-5 text-center text-[11px] text-muted-foreground sm:mx-8">
              <span className="flex items-center justify-center gap-1">
                <ShieldCheck aria-hidden="true" className="size-3" />
                档案与问题不会自动发送给模型。
              </span>
              <span>给 0–6 岁家长的陪伴空间</span>
            </footer>
          ) : null}
        </div>
      </div>
    </ActionWorkspaceProvider>
  );
}

export function AuthLayout() {
  const auth = useAccount();
  const location = useLocation();
  if (auth.loading || auth.unavailable) return <AccountGate />;
  if (auth.user)
    return <Navigate to={safeReturnTo(location.state?.from)} replace />;
  return (
    <div className="grid min-h-svh gap-4 p-3 sm:p-5 lg:grid-cols-[1.04fr_1fr]">
      <aside className="hidden flex-col rounded-[2rem] bg-auth-surface px-10 py-9 lg:flex xl:px-14">
        <Brand />
        <div className="flex flex-1 flex-col justify-center py-6">
          <div className="mx-auto w-full max-w-lg">
            <h2 className="font-display text-4xl leading-[1.45] font-semibold tracking-tight xl:text-[42px]">
              陪孩子，
              <br />
              一步一步长大。
            </h2>
            <p className="mt-5 text-sm leading-7 text-muted-foreground">
              记录养育中的问题，整理每一次尝试。
            </p>
          </div>
          <div className="mx-auto mt-5 w-full max-w-lg">
            <GrowthIllustration />
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col px-4 py-4 sm:px-12 sm:py-6 lg:px-14">
        <header className="pb-6 sm:pb-10 lg:pb-0">
          <div className="lg:hidden">
            <Brand />
          </div>
        </header>
        <main className="mx-auto flex w-full max-w-sm flex-1 items-start py-7 sm:items-center lg:py-12">
          <Outlet />
        </main>
        <footer className="py-3 text-center text-xs text-muted-foreground">
          <Link to="/login">AI 养育助手</Link>
        </footer>
      </div>
      <RouteFocus />
    </div>
  );
}
