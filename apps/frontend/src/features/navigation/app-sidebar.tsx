import { useEffect, useState } from 'react';
import {
  Baby,
  BookmarkCheck,
  ChevronRight,
  Menu,
  MessageSquarePlus,
} from 'lucide-react';
import { Link, NavLink } from 'react-router';
import type { Conversation } from '@parenting/contracts';
import { Brand } from '@/components/brand';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { AccountMenu } from '@/features/auth/account-menu';
import { usePageData, usePageList } from '@/features/children/use-page-data';
import { cn } from '@/lib/utils';

function SidebarContents({
  history,
  accountInitial,
  menuSide,
  onNavigate,
  canManage,
}: {
  history: ReturnType<typeof usePageList<Conversation>>;
  accountInitial: string;
  canManage: boolean;
  menuSide: 'right' | 'top';
  onNavigate: () => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col gap-7 px-5 py-7">
      <div className="flex shrink-0 flex-col gap-2">
        <Brand />
        <p className="pl-12 text-xs text-muted-foreground">
          给陪伴，多一点从容
        </p>
      </div>
      <nav aria-label="主要导航" className="shrink-0">
        <Button asChild variant="secondary" className="w-full justify-start">
          <NavLink to="/ask" onClick={onNavigate}>
            <MessageSquarePlus aria-hidden="true" data-icon="inline-start" />
            记录新问题
          </NavLink>
        </Button>
      </nav>
      <section
        aria-label="最近会话"
        className="flex min-h-0 flex-1 flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-medium text-muted-foreground">
            最近会话
          </h2>
          <Link
            to="/conversations"
            onClick={onNavigate}
            className="rounded-sm text-xs text-muted-foreground hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
          >
            全部
          </Link>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {history.loading ? (
            <p role="status" className="py-3 text-xs text-muted-foreground">
              正在加载会话…
            </p>
          ) : null}
          {history.error ? (
            <div role="alert" className="flex flex-col items-start gap-3 py-3">
              <p className="text-xs text-muted-foreground">暂时无法加载会话</p>
              <Button variant="outline" size="sm" onClick={history.reload}>
                重新加载会话
              </Button>
            </div>
          ) : null}
          {!history.loading && !history.error && !history.items.length ? (
            <p className="py-3 text-xs leading-6 text-muted-foreground">
              还没有会话，从一个新问题开始。
            </p>
          ) : null}
          <nav aria-label="历史会话">
            <ul className="flex flex-col gap-1">
              {history.items.map((row) => (
                <li key={row.id}>
                  <NavLink
                    to={`/conversations/${row.id}`}
                    onClick={onNavigate}
                    title={row.question}
                    className={({ isActive }) =>
                      cn(
                        'flex min-w-0 flex-col gap-1.5 rounded-lg px-3 py-3 outline-ring/50 hover:bg-secondary/60 focus-visible:outline-3',
                        isActive && 'bg-secondary',
                      )
                    }
                  >
                    <span className="line-clamp-2 break-words text-sm font-medium">
                      {row.question}
                    </span>
                    <span className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                      <span className="truncate">{row.subjectName}</span>
                      <span aria-hidden="true">·</span>
                      <time className="shrink-0" dateTime={row.createdAt}>
                        {new Date(row.createdAt).toLocaleDateString('zh-CN', {
                          timeZone: 'Asia/Shanghai',
                        })}
                      </time>
                    </span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          {history.moreError ? (
            <p role="alert" className="py-2 text-xs text-destructive">
              {history.moreError}
            </p>
          ) : null}
          {history.hasMore ? (
            <div className="pt-2">
              <Button
                variant="ghost"
                size="sm"
                className="w-full"
                disabled={history.pending || history.loading}
                onClick={() => {
                  void history.loadMore();
                }}
              >
                {history.pending ? '正在加载…' : '加载更多会话'}
              </Button>
            </div>
          ) : null}
        </div>
      </section>
      <div className="flex shrink-0 flex-col gap-4">
        <NavLink
          to="/actions"
          onClick={onNavigate}
          className="flex items-center gap-3 rounded-md py-2 text-sm hover:bg-secondary/60 aria-[current=page]:text-primary"
        >
          <BookmarkCheck aria-hidden="true" className="size-5" />
          我的行动
        </NavLink>
        <NavLink
          to="/children"
          onClick={onNavigate}
          className="flex min-w-0 items-center gap-3 rounded-md py-2 outline-ring/50 hover:bg-secondary/60 focus-visible:outline-3 aria-[current=page]:bg-secondary aria-[current=page]:text-primary"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
            <Baby aria-hidden="true" className="size-5" />
          </span>
          <span className="min-w-0 text-sm font-medium">
            孩子档案
            <span className="mt-1 block text-[11px] font-normal text-muted-foreground">
              添加后可复用背景
            </span>
          </span>
          <ChevronRight
            aria-hidden="true"
            className="ml-auto size-4 shrink-0 text-muted-foreground"
          />
        </NavLink>
        <Separator />
        <AccountMenu
          accountInitial={accountInitial}
          side={menuSide}
          canManageKnowledge={canManage}
        />
      </div>
    </div>
  );
}

export function AppSidebar({ accountInitial }: { accountInitial: string }) {
  const [open, setOpen] = useState(false);
  const access = usePageData<{ allowed: boolean }>('/admin/knowledge/access');
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 64rem)');

    const closeOnDesktop = () => {
      if (desktop.matches) setOpen(false);
    };

    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);
  const history = usePageList<Conversation>(
    '/conversations',
    'parenting:conversations-changed',
  );

  const contents = (menuSide: 'right' | 'top') => (
    <SidebarContents
      history={history}
      canManage={
        !access.loading && !access.error && access.data?.allowed === true
      }
      accountInitial={accountInitial}
      menuSide={menuSide}
      onNavigate={() => setOpen(false)}
    />
  );

  return (
    <>
      <aside
        aria-label="会话侧栏"
        className="sticky top-0 hidden h-svh min-h-0 border-r bg-card lg:block"
      >
        {contents('right')}
      </aside>
      <header className="flex items-center gap-3 border-b bg-card px-4 py-4 lg:hidden">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="打开会话侧栏">
              <Menu aria-hidden="true" />
            </Button>
          </SheetTrigger>
          <SheetContent
            side="left"
            onCloseAutoFocus={(event) => {
              if (document.querySelector('[data-slot="dialog-content"]'))
                event.preventDefault();
            }}
          >
            <SheetTitle className="sr-only">会话侧栏</SheetTitle>
            <SheetDescription className="sr-only">
              新问题、历史会话、孩子档案和账号
            </SheetDescription>
            {contents('top')}
          </SheetContent>
        </Sheet>
        <Brand />
      </header>
    </>
  );
}
