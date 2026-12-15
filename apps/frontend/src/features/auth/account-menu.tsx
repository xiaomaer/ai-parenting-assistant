import { useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  ExternalLink,
  Monitor,
  MonitorX,
  Trash2,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { FeedbackAlert } from '@/components/feedback-alert';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AccountDeletionDialog } from '@/features/data-deletions/account-deletion-dialog';
import { useAccount } from './auth-context';

export function AccountMenu({
  accountInitial,
  side = 'right',
  canManageKnowledge = false,
  onNavigate,
}: {
  accountInitial: string;
  side?: 'right' | 'top';
  canManageKnowledge?: boolean;
  onNavigate?: () => void;
}) {
  const auth = useAccount();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [showDeletion, setShowDeletion] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const accountName = auth.user?.name.trim() || auth.user?.email || '';

  async function signOut(all: boolean) {
    const success = await (all ? auth.revokeSessions() : auth.signOut());
    if (success) await navigate('/login', { replace: true, state: null });
  }

  return (
    <>
      <DropdownMenu
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (value) auth.clearError();
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                ref={trigger}
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`账号菜单：${accountName}`}
                className="shrink-0 pointer-coarse:size-11"
              >
                <span
                  aria-hidden="true"
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-sm text-primary"
                >
                  {accountInitial}
                </span>
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent className="max-w-64 break-all">
            账号菜单：{accountName}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent
          side={side}
          align={side === 'top' ? 'start' : 'end'}
          sideOffset={12}
          collisionPadding={8}
          className="w-56 max-w-[calc(100vw-1rem)]"
          aria-busy={auth.pending}
          onCloseAutoFocus={(event) => {
            if (showDeletion) event.preventDefault();
          }}
        >
          <DropdownMenuLabel className="break-all whitespace-normal">
            {accountName}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem asChild disabled={auth.pending}>
              <Link to="/memories" onClick={onNavigate}>
                <Bookmark aria-hidden="true" />
                长期记忆
              </Link>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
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
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={auth.pending}
            onSelect={() => setShowDeletion(true)}
          >
            <Trash2 aria-hidden="true" />
            注销账号
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {showDeletion ? (
        <AccountDeletionDialog
          onDismiss={() => setShowDeletion(false)}
          restoreFocus={() => trigger.current?.focus({ preventScroll: true })}
        />
      ) : null}
    </>
  );
}
