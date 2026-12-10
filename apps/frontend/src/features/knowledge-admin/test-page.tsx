import { FeedbackAlert } from '@/components/feedback-alert';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useMutation } from '@/features/children/use-page-data';
import type { KnowledgeTestResult } from '@parenting/contracts';
import { useState } from 'react';
import { adminApi } from './api';
import { AdminNotice } from './ui';

export function KnowledgeTestPage() {
  const [question, setQuestion] = useState('');
  const [age, setAge] = useState('');
  const [result, setResult] = useState<KnowledgeTestResult | null>(null);
  const action = useMutation();
  return (
    <section className="flex flex-col gap-5">
      <h2 className="text-lg font-medium">检索测试</h2>
      <AdminNotice title="使用正式检索链路">
        将问题发送给已配置的向量服务，使用现有额度；不生成聊天正文，不保存为普通会话。
      </AdminNotice>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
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
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="test-question">测试问题</FieldLabel>
            <Textarea
              id="test-question"
              value={question}
              maxLength={4000}
              required
              disabled={action.pending}
              onChange={(event) => {
                setQuestion(event.target.value);
                setResult(null);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="test-age">孩子月龄（留空表示未知）</FieldLabel>
            <Input
              id="test-age"
              type="number"
              min={0}
              max={83}
              value={age}
              disabled={action.pending}
              onChange={(event) => {
                setAge(event.target.value);
                setResult(null);
              }}
            />
          </Field>
        </FieldGroup>
        <div>
          <Button type="submit" disabled={action.pending || !question.trim()}>
            {action.pending ? '正在检索并核验…' : '执行检索测试'}
          </Button>
        </div>
      </form>
      {action.error ? (
        <FeedbackAlert type="error" title="检索未完成">
          {action.error}
        </FeedbackAlert>
      ) : null}
      {result ? (
        <div aria-live="polite" className="flex flex-col gap-5">
          <p>{result.message}</p>
          <p className="text-sm text-muted-foreground">
            当前准入阈值：{result.threshold} · 最终合格短卡：
            {result.cards.length}
          </p>
          {result.cards.map((card) => (
            <article key={card.id} className="flex flex-col gap-2">
              <h3 className="font-medium">{card.title}</h3>
              <p className="break-all text-xs text-muted-foreground">
                {result.scoreKind === 'rerank' ? '重排分数' : '余弦相似度'}：
                {card.score.toFixed(4)} · {card.sourceId} / {card.version} ·{' '}
                {card.age
                  ? `${card.age.minMonths}–${card.age.maxMonths} 个月`
                  : '未知'}
              </p>
              <p className="whitespace-pre-wrap break-words">{card.text}</p>
              <p className="break-words text-sm text-muted-foreground">
                限制：{card.limitations}
              </p>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}
