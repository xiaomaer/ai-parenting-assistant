import { useEffect, useRef, useState } from 'react';
import {
  Baby,
  BookmarkCheck,
  ChevronRight,
  Compass,
  Menu,
  MessageSquarePlus,
} from 'lucide-react';
import { Link, NavLink } from 'react-router';
import type { Conversation } from '@parenting/contracts';
import { Brand } from '@/components/brand';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { AccountMenu } from '@/features/auth/account-menu';
import { useActionWorkspace } from '@/features/action-cards/workspace';
import { usePageData, usePageList } from '@/features/children/use-page-data';
import { formatSidebarDate } from './sidebar-date';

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
    <TooltipProvider delayDuration={300}>
      <div className="flex h-full min-h-0 flex-col gap-4 px-4 pt-4 pb-3">
        <div className="shrink-0">
          <Brand />
        </div>
        <nav aria-label="主要导航" className="grid shrink-0 gap-2">
          <Button
            asChild
            variant="outline"
            size="lg"
            className="w-full justify-start aria-[current=page]:bg-secondary aria-[current=page]:text-primary-emphasis"
          >
            <NavLink to="/ask" onClick={onNavigate}>
              <MessageSquarePlus aria-hidden="true" data-icon="inline-start" />
              记录新问题
            </NavLink>
          </Button>
          <Button
            asChild
            variant="ghost"
            className="group relative h-auto min-h-15 w-full justify-start gap-2.5 rounded-lg border border-transparent py-2 text-left outline-ring/50 before:absolute before:top-1/2 before:left-0 before:hidden before:h-6 before:w-0.75 before:-translate-y-1/2 before:rounded-r-full before:bg-primary aria-[current=page]:border-primary/15 aria-[current=page]:bg-secondary aria-[current=page]:text-primary-emphasis aria-[current=page]:before:block"
          >
            <NavLink to="/discover" onClick={onNavigate}>
              <span className="grid size-8 shrink-0 place-items-center rounded-md bg-secondary text-primary-emphasis group-aria-[current=page]:bg-card">
                <Compass aria-hidden="true" className="size-5" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
                <span className="font-semibold">发现</span>
                <span className="text-xs font-normal text-muted-foreground">
                  按月龄找养育资料
                </span>
              </span>
              <ChevronRight aria-hidden="true" />
            </NavLink>
          </Button>
        </nav>
        <section
          aria-label="最近会话"
          className="flex min-h-0 flex-1 flex-col gap-2"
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
          <div className="-mr-4 min-h-0 flex-1 overflow-y-auto pr-4 scrollbar-thin">
            {history.loading ? (
              <p role="status" className="py-3 text-xs text-muted-foreground">
                正在加载会话…
              </p>
            ) : null}
            {history.error ? (
              <div
                role="alert"
                className="flex flex-col items-start gap-3 py-3"
              >
                <p className="text-xs text-muted-foreground">
                  暂时无法加载会话
                </p>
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
              <ul className="flex flex-col gap-0.5">
                {history.items.map((row) => (
                  <li key={row.id}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <NavLink
                          to={`/conversations/${row.id}`}
                          onClick={onNavigate}
                          className="flex min-h-12 min-w-0 flex-col justify-center gap-0.5 rounded-lg px-2.5 py-1 outline-ring/50 hover:bg-secondary/60 focus-visible:outline-3 aria-[current=page]:bg-secondary"
                        >
                          <span className="truncate text-sm leading-5">
                            {row.question}
                          </span>
                          <span className="flex min-w-0 items-center gap-1 text-[11px] leading-4 text-muted-foreground">
                            <span className="truncate">{row.subjectName}</span>
                            <span aria-hidden="true">·</span>
                            <time className="shrink-0" dateTime={row.createdAt}>
                              {formatSidebarDate(row.createdAt)}
                            </time>
                          </span>
                        </NavLink>
                      </TooltipTrigger>
                      <TooltipContent
                        side="right"
                        className="max-w-64 break-words"
                      >
                        {row.question}
                      </TooltipContent>
                    </Tooltip>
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
        <nav
          aria-label="常用入口"
          className="flex shrink-0 items-center gap-1 border-t pt-2"
        >
          <NavLink
            to="/actions"
            onClick={onNavigate}
            className="flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-2 text-sm whitespace-nowrap text-muted-foreground outline-ring/50 hover:bg-secondary/60 focus-visible:outline-3 aria-[current=page]:bg-secondary aria-[current=page]:text-primary pointer-coarse:min-h-11"
          >
            <BookmarkCheck aria-hidden="true" className="size-4 shrink-0" />
            我的行动
          </NavLink>
          <NavLink
            to="/children"
            onClick={onNavigate}
            className="flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-2 text-sm whitespace-nowrap text-muted-foreground outline-ring/50 hover:bg-secondary/60 focus-visible:outline-3 aria-[current=page]:bg-secondary aria-[current=page]:text-primary pointer-coarse:min-h-11"
          >
            <Baby aria-hidden="true" className="size-4 shrink-0" />
            孩子档案
          </NavLink>
          <AccountMenu
            accountInitial={accountInitial}
            side={menuSide}
            canManageKnowledge={canManage}
            onNavigate={onNavigate}
          />
        </nav>
      </div>
    </TooltipProvider>
  );
}

export function AppSidebar({ accountInitial }: { accountInitial: string }) {
  const [open, setOpen] = useState(false);
  const { deletedChildren, deletedConversations } = useActionWorkspace();
  const mobileSidebar = useRef<HTMLDivElement>(null);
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
      history={{
        ...history,
        items: history.items.filter(
          (row) =>
            !deletedConversations.has(row.id) &&
            (!row.childId || !deletedChildren.has(row.childId)),
        ),
      }}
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
            ref={mobileSidebar}
            side="left"
            className="w-70 max-w-[calc(100vw-2rem)]"
            onOpenAutoFocus={(event) => {
              const firstLink = mobileSidebar.current?.querySelector('a');
              if (firstLink) {
                event.preventDefault();
                firstLink.focus();
              }
            }}
            onCloseAutoFocus={(event) => {
              if (document.querySelector('[data-slot="dialog-content"]'))
                event.preventDefault();
            }}
          >
            <SheetTitle className="sr-only">会话侧栏</SheetTitle>
            <SheetDescription className="sr-only">
              新问题、发现、历史会话、孩子档案和账号
            </SheetDescription>
            {contents('top')}
          </SheetContent>
        </Sheet>
        <Brand />
      </header>
    </>
  );
}
