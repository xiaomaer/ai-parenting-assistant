import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import {
  getEmailError,
  getPasswordError,
  PASSWORD_REQUIREMENTS,
} from '@parenting/contracts';
import { FeedbackAlert } from '@/components/feedback-alert';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useAccount } from '@/features/auth/auth-context';
import {
  accountDeletionReceiptPath,
  readAccountDeletionToken,
} from '@/features/data-deletions/account-receipt-storage';
import { safeReturnTo } from '@/lib/routes';

function AuthHeading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <header className="mb-9">
      <h1
        tabIndex={-1}
        className="font-display text-3xl leading-tight font-semibold tracking-tight"
      >
        {title}
      </h1>
      <p className="mt-3 text-sm leading-7 text-muted-foreground">
        {description}
      </p>
    </header>
  );
}

export function AuthPanel({ mode }: { mode: 'login' | 'register' }) {
  const auth = useAccount();
  const location = useLocation();
  const navigate = useNavigate();
  const [email, setEmail] = useState(
    typeof location.state?.email === 'string' ? location.state.email : '',
  );
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState(
    typeof location.state?.notice === 'string' ? location.state.notice : '',
  );
  const [touched, setTouched] = useState({ email: false, password: false });
  const emailError = touched.email ? getEmailError(email) : '';
  const passwordError = touched.password ? getPasswordError(password) : '';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (auth.pending) return;
    setTouched({ email: true, password: true });
    const invalidEmail = getEmailError(email);
    const invalidPassword = getPasswordError(password);
    if (invalidEmail || invalidPassword) {
      event.currentTarget
        .querySelector<HTMLInputElement>(
          invalidEmail ? '#auth-email' : '#auth-password',
        )
        ?.focus();
      return;
    }
    setNotice('');
    const success = await (mode === 'register'
      ? auth.signUp(email.trim(), password)
      : auth.signIn(email.trim(), password));
    setPassword('');
    setTouched((value) => ({ ...value, password: false }));
    if (success && mode === 'register') {
      navigate('/login', {
        replace: true,
        state: {
          email: email.trim(),
          notice: '注册成功，请使用刚才的邮箱和密码登录。',
          from: safeReturnTo(location.state?.from),
        },
      });
    } else if (success) {
      navigate(safeReturnTo(location.state?.from), { replace: true });
    }
  }

  if (auth.loading)
    return (
      <section className="w-full" aria-busy="true" role="status">
        <AuthHeading title="正在确认账号状态" description="请稍候…" />
      </section>
    );
  if (auth.unavailable)
    return (
      <section className="flex w-full flex-col items-start gap-5">
        <FeedbackAlert type="error" title="暂时无法读取账号">
          请确认服务可用后重试。
        </FeedbackAlert>
        <Button onClick={auth.retry}>重新加载</Button>
      </section>
    );

  return (
    <section className="w-full">
      <AuthHeading
        title={mode === 'register' ? '创建账号' : '登录'}
        description={
          mode === 'register'
            ? '注册后使用邮箱和密码登录。'
            : '使用邮箱和密码登录。'
        }
      />
      <div>
        <form
          noValidate
          onSubmit={(event) => {
            void submit(event);
          }}
          aria-busy={auth.pending}
        >
          <FieldGroup>
            {auth.error ? (
              <FeedbackAlert
                type="error"
                title={mode === 'register' ? '注册失败' : '登录失败'}
              >
                {auth.error}
              </FeedbackAlert>
            ) : notice ? (
              <FeedbackAlert type="success" title="账号已创建">
                {notice}
              </FeedbackAlert>
            ) : null}
            <Field data-disabled={auth.pending} data-invalid={!!emailError}>
              <FieldLabel htmlFor="auth-email">邮箱</FieldLabel>
              <Input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="name@example.com"
                required
                maxLength={254}
                aria-invalid={!!emailError}
                aria-describedby={emailError ? 'email-error' : undefined}
                disabled={auth.pending}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                onBlur={() =>
                  setTouched((value) => ({ ...value, email: true }))
                }
              />
              {emailError ? (
                <FieldError id="email-error">{emailError}</FieldError>
              ) : null}
            </Field>
            <Field data-disabled={auth.pending} data-invalid={!!passwordError}>
              <FieldLabel htmlFor="auth-password">密码</FieldLabel>
              <Input
                id="auth-password"
                name="password"
                type="password"
                autoComplete={
                  mode === 'register' ? 'new-password' : 'current-password'
                }
                required
                minLength={8}
                maxLength={128}
                aria-invalid={!!passwordError}
                aria-describedby={
                  passwordError
                    ? 'password-help password-error'
                    : 'password-help'
                }
                disabled={auth.pending}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                onBlur={() =>
                  setTouched((value) => ({ ...value, password: true }))
                }
              />
              <FieldDescription id="password-help">
                {PASSWORD_REQUIREMENTS}。
              </FieldDescription>
              {passwordError ? (
                <FieldError id="password-error">{passwordError}</FieldError>
              ) : null}
            </Field>
            <Button type="submit" disabled={auth.pending}>
              {auth.pending
                ? '正在提交…'
                : mode === 'register'
                  ? '注册账号'
                  : '登录'}
            </Button>
          </FieldGroup>
        </form>
      </div>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-1">
        <span className="text-sm text-muted-foreground">
          {mode === 'register' ? '已有账号？' : '还没有账号？'}
        </span>
        {auth.allowRegistration || mode === 'register' ? (
          auth.pending ? (
            <span className="text-sm text-muted-foreground">
              {mode === 'register' ? '去登录' : '创建账号'}
            </span>
          ) : (
            <Button asChild variant="link">
              <Link
                to={mode === 'register' ? '/login' : '/register'}
                state={{ from: safeReturnTo(location.state?.from) }}
                onClick={auth.clearError}
              >
                {mode === 'register' ? '去登录' : '创建账号'}
              </Link>
            </Button>
          )
        ) : (
          <span className="text-sm text-muted-foreground">
            当前环境暂未开放注册。
          </span>
        )}
      </div>
      {mode === 'login' && readAccountDeletionToken() ? (
        <div className="text-center">
          <Button asChild variant="link">
            <Link to={accountDeletionReceiptPath}>核对注销回执</Link>
          </Button>
        </div>
      ) : null}
    </section>
  );
}
