import type { KnowledgeSourceSummary } from '@parenting/contracts';
import {
  BookOpen,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  FileText,
  HeartHandshake,
  MessagesSquare,
  Smile,
} from 'lucide-react';
import { Link } from 'react-router';
import { adminBase } from './api';
import { Status } from './ui';

const topics = new Map([
  ['亲子沟通', [MessagesSquare, 'bg-secondary text-primary-emphasis'] as const],
  [
    '发展与陪伴',
    [
      BookOpen,
      'bg-discovery-development/10 text-discovery-development',
    ] as const,
  ],
  [
    '父母成长',
    [
      HeartHandshake,
      'bg-discovery-communication/10 text-discovery-communication',
    ] as const,
  ],
  [
    '情绪与社交',
    [Smile, 'bg-discovery-emotions/10 text-discovery-emotions'] as const,
  ],
]);

export function SourceIcon({
  source,
  large = false,
}: {
  source: KnowledgeSourceSummary;
  large?: boolean;
}) {
  const [Icon, color] = topics.get(source.topics[0] ?? '') ?? [
    FileText,
    'bg-secondary text-primary-emphasis',
  ];
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-xl ${large ? 'size-11 sm:size-14' : 'size-9 sm:size-10'} ${color}`}
    >
      <Icon
        aria-hidden
        className={large ? 'size-6 sm:size-7' : 'size-5'}
        strokeWidth={1.75}
      />
    </span>
  );
}

export function SourceStatus({ source }: { source: KnowledgeSourceSummary }) {
  if (source.status === 'withdrawn')
    return <Status tone="neutral">已撤下</Status>;
  return source.readiness.eligible ? (
    <Status tone="success">具备问答资格</Status>
  ) : (
    <Status tone="warning">需要处理</Status>
  );
}

export function Check({
  ok,
  yes,
  no,
  label,
}: {
  ok: boolean;
  yes: string;
  no: string;
  label?: string;
}) {
  const Icon = ok ? CircleCheck : CircleAlert;
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap ${ok ? '' : 'text-amber-800'}`}
    >
      <Icon aria-hidden className={`size-4 ${ok ? 'text-success' : ''}`} />
      {label && <span className="lg:sr-only">{label}</span>}
      {ok ? yes : no}
    </span>
  );
}

export function sourcePath(id: string) {
  return `${adminBase}/sources/${encodeURIComponent(id)}`;
}

export function DetailLink({ id, label }: { id: string; label: string }) {
  return (
    <Link
      to={sourcePath(id)}
      className="inline-flex shrink-0 items-center gap-1 text-sm font-medium whitespace-nowrap text-primary-emphasis hover:underline"
    >
      {label}
      <ChevronRight aria-hidden className="size-4" />
    </Link>
  );
}
