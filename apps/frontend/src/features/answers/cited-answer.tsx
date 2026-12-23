import {
  createContext,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Streamdown, type Components } from 'streamdown';
import { cjk } from '@streamdown/cjk';
import type { AnswerCitation, KnowledgeReference } from '@parenting/contracts';
import { citationMarkdown, sourceLink } from '@/lib/answer-citations';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

type CitationContextValue = {
  targets: Map<string, AnswerCitation>;
  ready: boolean;
  open: (id: string, trigger: HTMLButtonElement) => void;
};
const CitationContext = createContext<CitationContextValue | null>(null);
const plugins = { cjk };

function CitationLink(props: unknown) {
  const { href, children } = props as { href?: string; children?: ReactNode };
  const context = useContext(CitationContext);
  const citation = href ? context?.targets.get(href) : undefined;
  if (!citation || !context) return <>{children}</>;
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      disabled={!context.ready}
      aria-label={`查看引用 ${citation.number}`}
      onClick={(event) =>
        context.open(citation.referenceId, event.currentTarget)
      }
    >
      [{citation.number}]
    </Button>
  );
}

const components: Components = { a: CitationLink };

export function CitedAnswer({
  text,
  citations = [],
  references = [],
  label,
  ready,
  active,
}: {
  text: string;
  citations?: AnswerCitation[] | undefined;
  references?: readonly KnowledgeReference[];
  label?: string | null;
  ready: boolean;
  active: boolean;
}) {
  const prefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const markdown = useMemo(
    () => citationMarkdown(text, citations, prefix),
    [text, citations, prefix],
  );
  const [selected, setSelected] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const source = ready
    ? references.find((item) => item.id === selected)
    : undefined;
  const context = useMemo(
    () => ({
      targets: markdown.targets,
      ready,
      open: (id: string, button: HTMLButtonElement) => {
        trigger.current = button;
        setSelected(id);
      },
    }),
    [markdown.targets, ready],
  );
  return (
    <CitationContext value={context}>
      <Streamdown
        plugins={plugins}
        components={components}
        skipHtml
        disallowedElements={['img']}
        mode={active ? 'streaming' : 'static'}
        isAnimating={active}
        controls={false}
      >
        {markdown.text}
      </Streamdown>
      {ready && references.length ? (
        <div
          className="mt-3 flex flex-wrap items-center gap-2"
          aria-label="实际引用资料"
        >
          <span className="text-sm text-muted-foreground">
            {label ?? `引用 ${references.length} 份资料`}
          </span>
          {references.map((item, index) => (
            <Button
              key={item.id}
              type="button"
              variant="outline"
              size="sm"
              className="max-w-full whitespace-normal text-left"
              onClick={(event) => context.open(item.id, event.currentTarget)}
            >
              [{index + 1}] {item.title}
            </Button>
          ))}
        </div>
      ) : ready && label ? (
        <p className="mt-3 text-sm text-muted-foreground">{label}</p>
      ) : null}
      {source ? (
        <section
          className="mt-3 grid gap-3 rounded-lg border p-4 text-sm break-words"
          aria-label={`资料原文：${source.title}`}
        >
          <p className="font-medium">{source.title}</p>
          {source.testMaterial ? (
            <Badge variant="secondary">项目自编测试资料 · 非权威来源</Badge>
          ) : null}
          <p className="text-muted-foreground">
            {source.organization} · 适用月龄 {source.age.minMonths}–
            {source.age.maxMonths} 个月
          </p>
          {source.version ? (
            <p className="text-muted-foreground">
              版本：{source.version}
              {source.publishedAt ? ` · 发布日期：${source.publishedAt}` : ''}
            </p>
          ) : null}
          {sourceLink(source.url) ? (
            <a
              href={sourceLink(source.url)!}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              查看来源页面
            </a>
          ) : null}
          <p className="text-muted-foreground">
            以下为完整短卡，未作个体适用或逐句语义核验。
          </p>
          <blockquote className="whitespace-pre-wrap border-l-2 pl-3">
            {source.excerpt}
          </blockquote>
          <p className="text-muted-foreground">
            使用限制：{source.limitations}
          </p>
          <div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSelected(null);
                trigger.current?.focus();
              }}
            >
              收起原文
            </Button>
          </div>
        </section>
      ) : null}
    </CitationContext>
  );
}
