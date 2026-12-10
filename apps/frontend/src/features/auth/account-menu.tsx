import { useState } from 'react';
import {
  BookOpen,
  ChevronRight,
  ExternalLink,
  Monitor,
  MonitorX,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { FeedbackAlert } from '@/components/feedback-alert';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAccount } from './auth-context';

export function AccountMenu({
  accountInitial,
  side = 'right',
  canManageKnowledge = false,
}: {
  accountInitial: string;
  side?: 'right' | 'top';
  canManageKnowledge?: boolean;
}) {
  const auth = useAccount();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const accountName = auth.user?.name.trim() || auth.user?.email || '';

  async function signOut(all: boolean) {
    const success = await (all ? auth.revokeSessions() : auth.signOut());
    if (success) await navigate('/login', { replace: true, state: null });
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) auth.clearError();
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`账号菜单：${accountName}`}
          title={accountName}
          className="flex w-full min-w-0 items-center gap-3 rounded-md py-1 text-left text-sm text-muted-foreground outline-ring/50 hover:text-primary focus-visible:outline-3 data-[state=open]:text-primary"
        >
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-primary"
          >
            {accountInitial}
          </span>
          <span className="truncate">{accountName}</span>
          <ChevronRight
            aria-hidden="true"
            className="ml-auto size-4 shrink-0"
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={side}
        align={side === 'top' ? 'start' : 'end'}
        sideOffset={12}
        collisionPadding={8}
        className="w-56 max-w-[calc(100vw-1rem)]"
        aria-busy={auth.pending}
      >
        {canManageKnowledge ? (
          <>
            <DropdownMenuGroup>
              <DropdownMenuItem asChild disabled={auth.pending}>
                <a
                  href="/admin/knowledge"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <BookOpen aria-hidden="true" />
                  知识库管理
                  <ExternalLink aria-hidden="true" className="ml-auto" />
                  <span className="sr-only">（在新页签中打开）</span>
                </a>
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuGroup>
          <DropdownMenuItem
            disabled={auth.pending}
            onSelect={(event) => {
              event.preventDefault();
              void signOut(false);
            }}
          >
            <Monitor aria-hidden="true" />
            退出登录
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={auth.pending}
            onSelect={(event) => {
              event.preventDefault();
              void signOut(true);
            }}
          >
            <MonitorX aria-hidden="true" />
            退出所有设备
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {auth.pending ? (
          <p
            role="status"
            className="px-2 py-1.5 text-xs text-muted-foreground"
          >
            正在退出…
          </p>
        ) : null}
        {auth.error ? (
          <div className="p-1">
            <FeedbackAlert type="error" title="退出失败">
              {auth.error}
            </FeedbackAlert>
          </div>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
