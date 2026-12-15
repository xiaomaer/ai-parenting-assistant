import { useEffect, useRef } from 'react';
import { PageHeader } from '@/features/navigation/page';

export function DeletionTime({ value }: { value: string }) {
  return (
    <time dateTime={value}>
      {new Date(value).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        dateStyle: 'medium',
        timeStyle: 'short',
      })}
    </time>
  );
}

export function DeletionImpact({
  entries,
}: {
  entries: ReadonlyArray<readonly [string, number]>;
}) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
      {entries.map(([label, count]) => (
        <div key={label} className="contents">
          <dt>{label}</dt>
          <dd>{count}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DeletionReceipt({
  title,
  back,
  completedAt,
  notice,
  entries,
}: {
  title: string;
  back: { to: string; label: string };
  completedAt: string;
  notice: string;
  entries: ReadonlyArray<readonly [string, number]>;
}) {
  const view = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      view.current?.querySelector('h1')?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div ref={view}>
      <PageHeader title={title} back={back} />
      <DeletionReceiptDetails
        completedAt={completedAt}
        notice={notice}
        entries={entries}
      />
    </div>
  );
}

export function DeletionReceiptDetails({
  completedAt,
  notice,
  entries,
}: {
  completedAt: string;
  notice: string;
  entries: ReadonlyArray<readonly [string, number]>;
}) {
  return (
    <section
      aria-label="删除回执"
      className="flex max-w-lg flex-col gap-4 rounded-lg border p-4 sm:p-6"
    >
      <h2 className="font-display text-lg font-medium">删除回执</h2>
      <p className="text-sm text-muted-foreground">
        完成时间 · <DeletionTime value={completedAt} />
      </p>
      <DeletionImpact entries={entries} />
      <p className="text-sm text-muted-foreground">{notice}</p>
    </section>
  );
}
