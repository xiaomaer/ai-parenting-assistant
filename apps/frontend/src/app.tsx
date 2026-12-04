import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useConnection } from '@/features/connection/use-connection';

const connectionText = {
  checking: { title: '正在检测连接', description: '正在确认前后端是否连通。' },
  connected: { title: '连接正常', description: '前后端已连通，可以继续搭建下一步功能。' },
  failed: { title: '暂时无法连接', description: '请确认后端已启动，然后重新检测。' },
} as const;

const connectionColor = {
  checking: 'text-muted-foreground',
  connected: 'text-primary',
  failed: 'text-destructive',
} as const;

export function App() {
  const { status, retry } = useConnection();
  const text = connectionText[status];

  return (
    <div className="mx-auto flex min-h-svh max-w-280 flex-col px-6 sm:px-12">
      <header className="flex min-h-22 items-center justify-between gap-5 border-b sm:min-h-28">
        <a className="inline-flex items-center gap-2.5 text-base leading-[normal] font-semibold tracking-[.02em] text-primary sm:gap-3.5 sm:text-lg sm:tracking-[.08em]" href="/" aria-label="AI 养育助手首页">
          <svg width="28" height="34" viewBox="0 0 28 34" fill="none" aria-hidden="true">
            <path d="M14 31V13" stroke="currentColor" strokeWidth="1.6" />
            <path d="M14 21C4 22 2 16 3 10c7-1 12 3 11 11Z" fill="currentColor" />
            <path d="M14 14C13 5 19 2 25 3c0 7-4 12-11 11Z" fill="currentColor" opacity=".55" />
          </svg>
          <span>AI 养育助手</span>
        </a>
        <Badge>开发预览</Badge>
      </header>

      <main className="max-w-190 flex-1 pt-15.5 pb-15 sm:pt-[clamp(60px,11vh,116px)] sm:pb-18">
        <p className="mb-6.5 text-xs leading-[normal] tracking-[.24em] text-primary">陪伴 · 理解 · 一起成长</p>
        <h1 className="mb-6 font-serif text-[clamp(30px,7.5vw,40px)] leading-[1.42] font-medium tracking-[.04em] sm:text-[clamp(36px,5.4vw,62px)]">每一天的陪伴，<br />从一件小事开始。</h1>
        <p className="mb-8.5 max-w-135 text-sm leading-[1.9] text-muted-foreground sm:mb-12 sm:text-[15px]">为 0–6 岁孩子的家长，整理有依据、可行动、能回顾的养育支持。</p>

        <section aria-label="工程连接检测" aria-busy={status === 'checking'}>
          <Card>
            <CardHeader role="status" aria-live="polite">
              <CardTitle className={connectionColor[status]}>{text.title}</CardTitle>
              <CardDescription>{text.description}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button onClick={retry} disabled={status === 'checking'}>
                重新检测<span aria-hidden="true">↗</span>
              </Button>
            </CardContent>
          </Card>
        </section>
        <p className="mt-4 mb-3 text-xs leading-[1.8] text-muted-foreground">当前仅验证基础工程连接，问答与个人资料功能尚未开放。</p>
      </main>

      <footer className="flex flex-col justify-between gap-2 border-t pt-6 pb-7.5 text-[11px] leading-[1.7] tracking-[.04em] text-muted-foreground sm:flex-row sm:gap-4.5 sm:leading-[normal]"><span>留一点从容，陪孩子慢慢长大。</span><span className="font-mono">工程基础 / T01</span></footer>
    </div>
  );
}
