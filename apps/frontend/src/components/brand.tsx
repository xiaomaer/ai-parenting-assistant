import { Link } from 'react-router';

export function Brand() {
  return (
    <Link
      className="inline-flex w-fit items-center gap-3 text-foreground"
      to="/"
      aria-label="AI 养育助手首页"
    >
      <span className="flex size-9 items-center justify-center rounded-xl bg-linear-to-br from-brand-start to-primary text-primary-foreground">
        <svg
          width="22"
          height="26"
          viewBox="0 0 28 34"
          fill="none"
          aria-hidden="true"
        >
          <path d="M14 31V13" stroke="currentColor" strokeWidth="1.6" />
          <path d="M14 21C4 22 2 16 3 10c7-1 12 3 11 11Z" fill="currentColor" />
          <path
            d="M14 14C13 5 19 2 25 3c0 7-4 12-11 11Z"
            fill="currentColor"
            opacity=".65"
          />
        </svg>
      </span>
      <span className="font-display text-lg font-semibold tracking-wide">
        AI 养育助手
      </span>
    </Link>
  );
}
