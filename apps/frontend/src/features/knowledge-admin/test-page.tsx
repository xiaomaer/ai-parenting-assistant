import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useMutation, usePageData } from '@/features/children/use-page-data';
import { contextRequest } from '@/lib/context-api';
import type { LibrarySearch, SourceDetail } from '@parenting/contracts';
import { adminBase } from './api';
import { PageHeading } from './ui';
import { area, line, months, CreateLinks } from './library-ui';

export function KnowledgeTestPage() {
  const [params, setParams] = useSearchParams();
  const sourceId = params.get('sourceId') ?? undefined;
  const source = usePageData<SourceDetail>(
    sourceId ? adminBase + '/sources/' + sourceId : null,
  );
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<LibrarySearch | null>(null);
  const m = useMutation();
  return (
    <section>
      <PageHeading title="检索测试" />
      <div className="grid gap-5 lg:grid-cols-[minmax(18rem,1fr)_2fr]">
        <form
          className={area}
          onChange={() => setResult(null)}
          onSubmit={(e) => {
            e.preventDefault();
            const ageMonths = Number(new FormData(e.currentTarget).get('age'));
            void m
              .perform(() =>
                contextRequest<LibrarySearch>(adminBase + '/search', {
                  method: 'POST',
                  body: { question, ageMonths, sourceId },
                  timeoutMs: 99000,
                }),
              )
              .then(setResult);
          }}
        >
          <h2 className="font-semibold">测试条件</h2>
          {sourceId ? (
            <div>
              {source.data?.source.indexMismatch && (
                <p role="alert">索引配置已变更，请核对授权并重新导入资料。</p>
              )}
              {source.data?.source.title ?? '指定资料'}{' '}
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setParams({});
                  setResult(null);
                }}
              >
                切换到全库
              </Button>
            </div>
          ) : (
            <p>全库 · 有效原文和问答精选</p>
          )}
          <label>
            家长问题
            <Textarea
              required
              disabled={m.pending}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="例如，孩子不肯收玩具怎么办？"
            />
          </label>
          <label>
            本次月龄
            <Input
              name="age"
              required
              disabled={m.pending}
              type="number"
              min={0}
              placeholder="0–72 月"
            />
          </label>
          <Button
            type="submit"
            disabled={
              m.pending ||
              !question.trim() ||
              !!source.data?.source.indexMismatch
            }
          >
            {m.pending ? '正在检索…' : '开始检索'}
          </Button>
          <p className="text-sm text-muted-foreground">
            只检查依据，不生成回答或保存会话。
          </p>
        </form>
        <section className={area} aria-live="polite">
          <h2 className="font-semibold">检索结果</h2>
          {m.error && <p role="alert">{m.error}</p>}
          {!result && !m.error && (
            <p className="text-muted-foreground">
              输入问题和月龄后，可在这里核对原文及匹配程度。
            </p>
          )}
          {result && (
            <>
              <p>
                {result.reason === 'AGE_OUT_OF_SCOPE'
                  ? '超出 0–72 月适用范围'
                  : result.reason === 'AGE_MISMATCH'
                    ? '该资料与本次月龄不符'
                    : result.reason === 'BELOW_THRESHOLD' && result.scores
                      ? '最高分 ' +
                        result.scores.best.toFixed(5) +
                        '，未达到门槛 ' +
                        result.scores.minimum.toFixed(5)
                      : result.reason === 'EMPTY'
                        ? '缺少依据，可调整问题或补充资料'
                        : '命中 ' + result.hits.length + ' 条'}
              </p>
              {result.excludedByAge > 0 && (
                <p>按月龄排除 {result.excludedByAge} 条，相关性未评估。</p>
              )}
              {result.hits.map((row) => (
                <article key={row.id} className="grid gap-3 border-t pt-4">
                  <h3 className="font-semibold">
                    {row.title} · {row.author}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {row.support === 'direct' ? '直接支持' : '部分支持'} ·{' '}
                    {months(row.age)} · {row.locator.label} ·{' '}
                    {row.method === 'rerank' ? '重排得分' : '余弦相似度'}{' '}
                    {row.score.toFixed(3)}
                  </p>
                  <p className="whitespace-pre-wrap leading-7">{row.text}</p>
                  <small>{row.reason}</small>
                  <div className={line}>
                    <Button asChild variant="outline">
                      <Link
                        to={
                          adminBase +
                          (row.feature
                            ? '/features/' + row.sourceId
                            : '/sources/' + row.sourceId + '?chunkId=' + row.id)
                        }
                      >
                        查看原文
                      </Link>
                    </Button>
                    <CreateLinks p={row} />
                  </div>
                </article>
              ))}
            </>
          )}
        </section>
      </div>
    </section>
  );
}
