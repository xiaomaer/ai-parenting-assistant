import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useConnection } from '@/features/connection/use-connection';
import { AuthPanel } from '@/features/auth/auth-panel';
import { Brand } from '@/components/brand';
import { GrowthIllustration } from '@/features/auth/growth-illustration';

const connectionText = {
  checking: '正在检测连接',
  connected: '连接正常',
  failed: '暂时无法连接',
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
    <div className="grid min-h-svh gap-4 p-3 sm:p-5 lg:grid-cols-[1.04fr_1fr]">
      <aside className="hidden flex-col rounded-[2rem] bg-auth-surface px-10 py-9 lg:flex xl:px-14">
        <Brand />
        <div className="flex flex-1 flex-col justify-center py-6">
          <div className="mx-auto w-full max-w-lg">
            <p className="mb-5 text-xs font-medium tracking-[.18em] text-primary">陪伴 · 理解 · 一起成长</p>
            <h2 className="font-display text-4xl leading-[1.45] font-semibold tracking-tight xl:text-[42px]">每一步成长，<br />都有温柔的陪伴。</h2>
            <p className="mt-5 max-w-sm text-sm leading-7 text-muted-foreground">为 0–6 岁孩子的家长，整理有依据、可行动、能回顾的养育支持。</p>
          </div>
          <div className="mx-auto mt-5 w-full max-w-lg"><GrowthIllustration /></div>
        </div>
        <p className="text-xs leading-6 text-muted-foreground">每个孩子都有自己的节奏，成长的路上，我们慢慢来。</p>
      </aside>

      <div className="flex min-w-0 flex-col px-4 py-4 sm:px-12 sm:py-6 lg:px-14">
        <header className="pb-6 sm:pb-10 lg:pb-0">
          <div className="lg:hidden"><Brand /></div>
        {/* <Badge>开发预览</Badge> */}
        </header>

        {/* <div className="flex flex-wrap items-center gap-3" aria-label="服务连接检测" aria-busy={status === 'checking'}>
          <p className={connectionColor[status]} role="status" aria-live="polite">{text}</p>
          <Button variant="outline" onClick={retry} disabled={status === 'checking'}>重新检测</Button>
        </div> */}
        {/* <p className="mt-4 text-sm text-muted-foreground">目前可注册和登录，养育问答与孩子档案将在后续开放。</p> */}
        <main className="mx-auto flex w-full max-w-sm flex-1 items-start py-7 sm:items-center lg:py-12" aria-label="账号注册与登录"><AuthPanel /></main>

        <footer className="mt-8 pb-2 text-center text-xs leading-6 text-muted-foreground">留一点从容，陪孩子慢慢长大。</footer>
      </div>
    </div>
  );
}
