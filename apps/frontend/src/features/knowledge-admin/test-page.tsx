import { FeedbackAlert } from '@/components/feedback-alert';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@/components/ui/input-group';
import { Textarea } from '@/components/ui/textarea';
import { useMutation } from '@/features/children/use-page-data';
import type { KnowledgeTestResult } from '@parenting/contracts';
import { Info, Search, ScanSearch } from 'lucide-react';
import { useState } from 'react';
import { adminApi } from './api';
import { DetailLink } from './source-ui';
import { heading, PageHeading, panel } from './ui';

export function KnowledgeTestPage() {
  const [question, setQuestion] = useState('');
  const [age, setAge] = useState('');
  const [result, setResult] = useState<KnowledgeTestResult | null>(null);
  const action = useMutation();

  function resetResult() {
    setResult(null);
    action.clearError();
  }

  return (
    <section>
      <PageHeading title="检索测试" />
      <div className="grid items-start gap-4 lg:grid-cols-[36%_1fr] lg:gap-6">
        <form
          className={`${panel} flex flex-col gap-5 p-4 sm:gap-6 sm:p-7`}
          onSubmit={(event) => {
            event.preventDefault();
            if (!question.trim() || action.pending) return;
            setResult(null);
            void action.perform(async () => {
              const data = await adminApi.test(
                question,
                age === '' ? null : Number(age),
              );
              setResult(data);
              return true;
            });
          }}
        >
          <h2 className={heading}>测试条件</h2>
          <Field>
            <div className="flex justify-between gap-2">
              <FieldLabel htmlFor="test-question">测试问题</FieldLabel>
              <span className="text-[13px] whitespace-nowrap text-muted-foreground">
                {question.length} / 4000
              </span>
            </div>
            <Textarea
              id="test-question"
              value={question}
              placeholder="输入要验证的养育问题"
              maxLength={4000}
              required
              disabled={action.pending}
              className="min-h-24 sm:min-h-32"
              onChange={(event) => {
                setQuestion(event.target.value);
                resetResult();
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="test-age">
              孩子月龄{' '}
              <span className="font-normal text-muted-foreground">
                （选填）
              </span>
            </FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="test-age"
                type="number"
                placeholder="留空表示未知"
                min={0}
                max={83}
                value={age}
                disabled={action.pending}
                onChange={(event) => {
                  setAge(event.target.value);
                  resetResult();
                }}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>个月</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
          </Field>
          <div className="flex gap-2 rounded-lg bg-secondary/60 p-3 text-[13px] leading-relaxed text-muted-foreground">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
            正式检索会将问题发送给向量服务并消耗额度。不会生成聊天回答，也不会保存为会话。
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              type="button"
              disabled={action.pending}
              onClick={() => {
                setQuestion('');
                setAge('');
                resetResult();
              }}
            >
              清空
            </Button>
            <Button type="submit" disabled={action.pending || !question.trim()}>
              <Search aria-hidden />
              {action.pending ? '正在检索并核验…' : '执行检索测试'}
            </Button>
          </div>
        </form>
        <section
          className={panel}
          aria-live="polite"
          aria-busy={action.pending}
        >
          <div className="flex items-center justify-between gap-2 p-4 sm:p-6">
            <h2 className={heading}>检索结果</h2>
            {result && (
              <span className="flex gap-2 text-[13px] text-muted-foreground">
                准入阈值　
                <strong className="text-foreground">
                  {result.threshold.toLocaleString('zh-CN', {
                    minimumFractionDigits: 4,
                    maximumFractionDigits: 16,
                  })}
                </strong>
              </span>
            )}
          </div>
          {action.error ? (
            <div className="px-4 pb-4">
              <FeedbackAlert type="error" title="检索未完成">
                {action.error}
              </FeedbackAlert>
            </div>
          ) : result ? (
            <Results result={result} />
          ) : (
            <div className="flex flex-col items-center gap-4 border-t px-4 py-12 text-sm text-muted-foreground lg:py-32">
              <ScanSearch aria-hidden className="size-8 text-primary" />
              {action.pending
                ? '正在检索并核验…'
                : '执行检索测试后，可在这里查看命中的短卡。'}
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

function Results({ result }: { result: KnowledgeTestResult }) {
  return (
    <>
      <div className="flex items-center justify-between gap-3 border-y bg-app-background px-4 py-3 text-[13px] text-muted-foreground sm:px-6">
        <span>
          命中{' '}
          <strong className="text-primary-emphasis">
            {result.cards.length}
          </strong>{' '}
          张合格短卡
        </span>
        <span>{result.scoreKind === 'rerank' ? '重排分数' : '余弦相似度'}</span>
      </div>
      <p className="border-b px-4 py-2 text-[13px] text-muted-foreground sm:px-6">
        {result.message}
      </p>
      {result.cards.map((card, i) => (
        <article
          key={card.id}
          className="space-y-2 border-b p-4 last:border-0 sm:space-y-3 sm:px-6 sm:py-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <span className="rounded-md bg-secondary px-1.5 py-1 text-xs font-semibold text-primary-emphasis">
                {String(i + 1).padStart(2, '0')}
              </span>
              <div>
                <h3 className="font-semibold">{card.title}</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {card.sourceId}　·　{card.version}　·　
                  {card.age
                    ? `${card.age.minMonths}–${card.age.maxMonths} 个月`
                    : '适龄未知'}
                </p>
              </div>
            </div>
            <strong className="font-display text-lg text-primary-emphasis tabular-nums">
              {card.score.toFixed(4)}
            </strong>
          </div>
          <p className="text-[15px] leading-relaxed whitespace-pre-wrap">
            {card.text}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-5">
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              限制　{card.limitations}
            </p>
            <div className="self-end">
              <DetailLink id={card.sourceId} label="查看来源" />
            </div>
          </div>
        </article>
      ))}
    </>
  );
}
