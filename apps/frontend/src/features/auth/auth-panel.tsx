import { useState, type FormEvent } from 'react';
import { getEmailError, getPasswordError, PASSWORD_REQUIREMENTS } from '@parenting/contracts';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/features/auth/use-auth';

function AuthHeading({ title, description }: { title: string; description: string }) {
  return (
    <header className="mb-9">
      <h1 className="font-display text-3xl leading-tight font-semibold tracking-tight">{title}</h1>
      <p className="mt-3 text-sm leading-7 text-muted-foreground">{description}</p>
    </header>
  );
}

export function AuthPanel() {
  const auth = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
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
      event.currentTarget.querySelector<HTMLInputElement>(invalidEmail ? '#auth-email' : '#auth-password')?.focus();
      return;
    }
    setNotice('');
    const success = await (mode === 'register' ? auth.signUp(email.trim(), password) : auth.signIn(email.trim(), password));
    setPassword('');
    setTouched(value => ({ ...value, password: false }));
    if (success && mode === 'register') {
      setMode('login');
      setNotice('注册成功，请使用刚才的邮箱和密码登录。');
    }
  }

  if (auth.loading) return <section className="w-full" aria-busy="true" role="status"><AuthHeading title="正在确认账号状态" description="请稍候…" /></section>;
  if (auth.unavailable) return (
    <section className="w-full">
      <AuthHeading title="暂时无法读取账号" description="请确认服务可用后重试。" />
      <Button onClick={auth.retry}>重新加载</Button>
    </section>
  );

  if (auth.user) return (
    <section className="w-full">
      <AuthHeading title="欢迎回来" description="你已登录 AI 养育助手。" />
      <div className="flex flex-col gap-4">
        <p className="break-all text-sm">{auth.user.email}</p>
        <p className="text-sm text-muted-foreground">账号已准备好，孩子档案和养育问答将在后续开放。</p>
        {auth.error ? <Alert variant="destructive"><AlertDescription>{auth.error}</AlertDescription></Alert> : null}
      </div>
      <div className="mt-8 flex flex-wrap gap-3">
        <Button disabled={auth.pending} onClick={() => { void auth.signOut(); }}>{auth.pending ? '正在处理…' : '退出登录'}</Button>
        <Button variant="outline" disabled={auth.pending} onClick={() => { void auth.revokeSessions(); }}>退出所有设备</Button>
      </div>
    </section>
  );

  return (
    <section className="w-full">
      <AuthHeading title={mode === 'register' ? '创建你的账号' : '登录你的账号'} description={mode === 'register' ? '先用邮箱和密码注册，再登录开始使用。' : '用邮箱和密码，回到你的养育空间。'} />
      <div>
        <form noValidate onSubmit={event => { void submit(event); }} aria-busy={auth.pending}>
          <FieldGroup>
            {notice ? <Alert role="status"><AlertTitle>账号已创建</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert> : null}
            <Field data-disabled={auth.pending} data-invalid={!!emailError}>
              <FieldLabel htmlFor="auth-email">邮箱</FieldLabel>
              <Input id="auth-email" name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="name@example.com" required maxLength={254} aria-invalid={!!emailError} aria-describedby={emailError ? 'email-error' : undefined} disabled={auth.pending} value={email} onChange={event => setEmail(event.target.value)} onBlur={() => setTouched(value => ({ ...value, email: true }))} />
              {emailError ? <FieldError id="email-error">{emailError}</FieldError> : null}
            </Field>
            <Field data-disabled={auth.pending} data-invalid={!!passwordError}>
              <FieldLabel htmlFor="auth-password">密码</FieldLabel>
              <Input id="auth-password" name="password" type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required minLength={8} maxLength={128} aria-invalid={!!passwordError} aria-describedby={passwordError ? 'password-help password-error' : 'password-help'} disabled={auth.pending} value={password} onChange={event => setPassword(event.target.value)} onBlur={() => setTouched(value => ({ ...value, password: true }))} />
              <FieldDescription id="password-help">{PASSWORD_REQUIREMENTS}。</FieldDescription>
              {passwordError ? <FieldError id="password-error">{passwordError}</FieldError> : null}
            </Field>
            {auth.error ? <Alert variant="destructive"><AlertDescription>{auth.error}</AlertDescription></Alert> : null}
            <Button type="submit" disabled={auth.pending}>{auth.pending ? '正在提交…' : mode === 'register' ? '注册账号' : '登录'}</Button>
          </FieldGroup>
        </form>
      </div>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-1">
        <span className="text-sm text-muted-foreground">{mode === 'register' ? '已有账号？' : '还没有账号？'}</span>
        {auth.allowRegistration || mode === 'register' ? (
          <Button type="button" variant="link" disabled={auth.pending} onClick={() => { setMode(mode === 'register' ? 'login' : 'register'); setPassword(''); setTouched({ email: false, password: false }); setNotice(''); auth.clearError(); }}>
            {mode === 'register' ? '去登录' : '创建账号'}
          </Button>
        ) : <span className="text-sm text-muted-foreground">当前环境暂未开放注册。</span>}
      </div>
    </section>
  );
}
