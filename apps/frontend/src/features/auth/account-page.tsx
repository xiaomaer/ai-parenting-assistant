import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { FeedbackAlert } from '@/components/feedback-alert';
import { PageHeader } from '@/features/navigation/page';
import { useAccount } from './auth-context';

export function AccountPage() {
  const auth = useAccount();
  const navigate = useNavigate();

  async function signOut(all: boolean) {
    const success = await (all ? auth.revokeSessions() : auth.signOut());
    if (success) await navigate('/login', { replace: true, state: null });
  }

  return (
    <div className="max-w-xl">
      <PageHeader title="账号" />
      <dl className="border-y py-6">
        <dt className="text-sm text-muted-foreground">登录邮箱</dt>
        <dd className="mt-3 break-all">{auth.user?.email}</dd>
      </dl>
      <section
        className="mt-9 flex flex-col gap-5"
        aria-labelledby="session-heading"
      >
        <h2 id="session-heading" className="font-medium">
          登录设备
        </h2>
        <p className="text-sm text-muted-foreground">
          退出后需要重新登录才能查看档案和会话。
        </p>
        {auth.error ? (
          <FeedbackAlert type="error" title="退出失败">
            {auth.error}
          </FeedbackAlert>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button
            variant="outline"
            disabled={auth.pending}
            onClick={() => {
              void signOut(false);
            }}
          >
            退出登录
          </Button>
          <Button
            variant="ghost"
            disabled={auth.pending}
            onClick={() => {
              void signOut(true);
            }}
          >
            退出所有设备
          </Button>
        </div>
      </section>
    </div>
  );
}
