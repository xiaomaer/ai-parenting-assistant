import { useConnection } from './features/connection/use-connection';

const connectionText = {
  checking: { title: '正在检测连接', description: '正在确认前后端是否连通。' },
  connected: { title: '连接正常', description: '前后端已连通，可以继续搭建下一步功能。' },
  failed: { title: '暂时无法连接', description: '请确认后端已启动，然后重新检测。' },
} as const;

export function App() {
  const { status, retry } = useConnection();
  const text = connectionText[status];

  return (
    <div className="page">
      <header className="page-header">
        <a className="brand" href="/" aria-label="AI 养育助手首页">
          <svg width="28" height="34" viewBox="0 0 28 34" fill="none" aria-hidden="true">
            <path d="M14 31V13" stroke="currentColor" strokeWidth="1.6" />
            <path d="M14 21C4 22 2 16 3 10c7-1 12 3 11 11Z" fill="currentColor" />
            <path d="M14 14C13 5 19 2 25 3c0 7-4 12-11 11Z" fill="currentColor" opacity=".55" />
          </svg>
          <span>AI 养育助手</span>
        </a>
        <span className="preview-label">开发预览</span>
      </header>

      <main>
        <p className="eyebrow">陪伴 · 理解 · 一起成长</p>
        <h1>每一天的陪伴，<br />从一件小事开始。</h1>
        <p className="intro">为 0–6 岁孩子的家长，整理有依据、可行动、能回顾的养育支持。</p>

        <section className="connection" aria-label="工程连接检测" aria-busy={status === 'checking'}>
          <div className="connection-copy" role="status" aria-live="polite">
            <p className={`connection-title ${status}`}><span className="status-dot" />{text.title}</p>
            <p>{text.description}</p>
          </div>
          <button onClick={retry} disabled={status === 'checking'}>重新检测<span aria-hidden="true"> ↗</span></button>
        </section>
        <p className="scope-note">当前仅验证基础工程连接，问答与个人资料功能尚未开放。</p>
      </main>

      <footer><span>留一点从容，陪孩子慢慢长大。</span><span>工程基础 / T01</span></footer>
    </div>
  );
}
