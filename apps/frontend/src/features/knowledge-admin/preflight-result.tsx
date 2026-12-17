import { FeedbackAlert } from '@/components/feedback-alert';
import { Button } from '@/components/ui/button';
import type { KnowledgePreflight } from '@parenting/contracts';
import { useEffect, useRef } from 'react';
import { issueField } from './form-model';
import { heading, panel, Status } from './ui';

export function PreflightResult({
  report,
  pending,
  discovery,
  onConfirm,
  onEdit,
}: {
  report: KnowledgePreflight;
  pending: boolean;
  discovery: boolean;
  onConfirm: () => void;
  onEdit: ((step: number) => void) | undefined;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: 'start' });
  }, [report]);
  return (
    <section
      aria-live="polite"
      className={`${panel} flex flex-col gap-4 p-4 sm:p-6`}
    >
      <div className="flex items-center justify-between">
        <h2 tabIndex={-1} ref={title} className={`${heading} scroll-mt-6`}>
          检查结果
        </h2>
        <Status tone={report.valid ? 'success' : 'error'}>
          {report.valid ? '预检通过' : '需要修改'}
        </Status>
      </div>
      {report.issues.length > 0 && (
        <FeedbackAlert type="error" title="请修正以下字段">
          <ul className="list-inside list-disc">
            {report.issues.map((issue, i) => {
              const field = issueField(issue.path);
              return (
                <li key={i}>
                  {field && onEdit ? (
                    <button
                      type="button"
                      className="cursor-pointer font-medium underline underline-offset-2"
                      onClick={() => onEdit(field.step)}
                    >
                      第 {field.step + 1} 步 · {field.label}
                    </button>
                  ) : (
                    <code>{issue.path}</code>
                  )}{' '}
                  · {issue.message}
                </li>
              );
            })}
          </ul>
        </FeedbackAlert>
      )}
      {report.warnings.length > 0 && (
        <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
          <h3 className="font-semibold">可用性与版本影响</h3>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {report.warnings.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      {report.valid && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm [&_dt]:text-muted-foreground">
          <dt>变更字段</dt>
          <dd>{report.changes.join('、') || '无变化'}</dd>
          <dt>预期状态版本</dt>
          <dd>{report.expectedRevision}</dd>
        </dl>
      )}
      {report.chunks.map((chunk) => (
        <article key={chunk.ordinal} className="border-t pt-4">
          <h3 className="text-sm font-medium">
            片段 {chunk.ordinal + 1} · {Array.from(chunk.text).length} 个字符
            {chunk.age &&
              ` · ${chunk.age.minMonths}–${chunk.age.maxMonths} 个月`}
          </h3>
          <p className="mt-2 text-sm leading-7 whitespace-pre-wrap">
            {chunk.text}
          </p>
        </article>
      ))}
      {report.valid && (
        <div className="flex justify-end border-t pt-4">
          <Button disabled={pending} onClick={onConfirm}>
            {discovery ? '发布发现设置' : '导入并切换当前版本'}
          </Button>
        </div>
      )}
    </section>
  );
}
