import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  purposes,
  formats,
  type SourceInput,
  type SourceSummary,
} from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect } from '@/components/ui/native-select';
import { contextRequest } from '@/lib/context-api';
import { useMutation } from '@/features/children/use-page-data';
import { adminBase } from './api';
import { PageHeading } from './ui';
import { area, line, RangeInputs, readAge, purposeNames } from './library-ui';

type Item = {
  key: string;
  file?: File;
  format: SourceInput['format'];
  title: string;
  origin: string;
  text?: string;
  message?: string;
  done?: boolean;
};

export function KnowledgeImportPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [purpose, setPurpose] = useState<SourceInput['purpose']>('both');
  const [review, setReview] = useState<SourceInput['review']>('ordinary');
  const [mode, setMode] = useState<'files' | 'url' | 'paste'>('files');
  const m = useMutation();
  const navigate = useNavigate();
  const qa = ['qa', 'both'].includes(purpose);

  const isCurrentSource = (item: Item) =>
    (item.file ? 'files' : item.format) === mode;

  const currentItems = items.filter(isCurrentSource);

  function edit(key: string, change: Partial<Item>) {
    setItems((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...change } : row)),
    );
  }

  async function submit(form: FormData) {
    const age = readAge(form);
    if (age && !form.get('basis'))
      throw Error('请注明月龄依据，或留空让系统按正文判断');
    let failures = 0;
    for (const item of currentItems) {
      if (item.done) continue;
      const metadata: SourceInput = {
        requestKey: item.key,
        format: item.format,
        title: item.title,
        origin: item.origin,
        author: String(form.get('author')),
        topic: String(form.get('topic')),
        purpose,
        storage: true,
        generation: form.has('generation'),
        embedding: form.has('embedding'),
        rerank: form.has('rerank'),
        age,
        ageBasis: String(form.get('basis')),
        review,
        reviewBasis: String(form.get('reviewBasis') ?? ''),
      };
      try {
        const body = new FormData();
        body.set('metadata', JSON.stringify(metadata));
        if (item.file) body.set('file', item.file);
        const result = await contextRequest<
          SourceSummary & { duplicate: boolean }
        >(adminBase + '/sources', {
          method: 'POST',
          body: item.file ? body : { metadata, text: item.text },
          timeoutMs: 90000,
        });
        edit(item.key, {
          message: result.duplicate ? '已有相同资料' : '已接收',
          done: true,
        });
        if (result.duplicate) failures++;
      } catch (error) {
        failures++;
        edit(item.key, {
          message: error instanceof Error ? error.message : '接收失败',
        });
      }
    }
    const hasOtherDrafts = items.some(
      (item) => !item.done && !isCurrentSource(item),
    );
    if (!failures && !hasOtherDrafts) navigate(adminBase);
  }

  return (
    <section>
      <PageHeading title="导入资料">
        <Button asChild variant="outline">
          <Link to={adminBase}>返回资料库</Link>
        </Button>
      </PageHeading>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          void m.perform(() => submit(data));
        }}
      >
        <fieldset
          disabled={m.pending}
          className="grid min-w-0 gap-5 lg:grid-cols-[1.3fr_1fr]"
        >
          <section className={area}>
            <h2 className="font-semibold">1　添加来源</h2>
            <div className={line}>
              {(['files', 'url', 'paste'] as const).map((key, i) => (
                <Button
                  key={key}
                  type="button"
                  variant={mode === key ? 'default' : 'outline'}
                  onClick={() => setMode(key)}
                >
                  {['本地文件', '公开链接', '粘贴正文'][i]}
                </Button>
              ))}
            </div>
            {mode === 'files' ? (
              <>
                <Input
                  aria-label="添加文件"
                  type="file"
                  multiple
                  accept=".pdf,.docx,.html,.htm,.txt,.md,.markdown"
                  onChange={(e) => {
                    const rows: Item[] = [];
                    for (const file of Array.from(e.target.files ?? [])) {
                      const suffix = file.name.split('.').pop()!.toLowerCase();
                      const format =
                        suffix === 'htm'
                          ? 'html'
                          : suffix === 'markdown'
                            ? 'md'
                            : suffix;
                      const supported = formats.some(
                        (x) => x === format && !['paste', 'url'].includes(x),
                      );
                      rows.push({
                        key: crypto.randomUUID(),
                        file,
                        format: format as Item['format'],
                        title: file.name.replace(/\.[^.]+$/u, ''),
                        origin: file.name,
                        ...(!supported || file.size > 20 * 1024 * 1024
                          ? {
                              done: true,
                              message: '已跳过，格式不支持或超过 20 MB',
                            }
                          : {}),
                      });
                    }
                    setItems([...items, ...rows]);
                    e.target.value = '';
                  }}
                />
                <p className="text-sm text-muted-foreground">
                  可多选 PDF、DOCX、HTML、Markdown 和 TXT，单份最多 20 MB。
                </p>
              </>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setItems([
                    ...items,
                    {
                      key: crypto.randomUUID(),
                      format: mode,
                      title: '',
                      origin: mode === 'paste' ? '自编' : '',
                      ...(mode === 'paste' ? { text: '' } : {}),
                    },
                  ])
                }
              >
                添加{mode === 'url' ? '链接' : '正文'}
              </Button>
            )}
            {currentItems.map((row) => (
              <div key={row.key} className="grid gap-3 border-t pt-4">
                <div className={line}>
                  <strong>
                    {row.file?.name ??
                      (row.format === 'url' ? '公开文章' : '粘贴正文')}
                  </strong>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      setItems(items.filter((i) => i.key !== row.key))
                    }
                  >
                    移除
                  </Button>
                </div>
                {!row.done && (
                  <>
                    <label>
                      标题
                      <Input
                        required
                        value={row.title}
                        onChange={(e) =>
                          edit(row.key, { title: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      {row.format === 'url'
                        ? '文章网址'
                        : '原作出处（外部摘录请标明原作）'}
                      <Input
                        required
                        type={row.format === 'url' ? 'url' : 'text'}
                        value={row.origin}
                        onChange={(e) =>
                          edit(row.key, { origin: e.target.value })
                        }
                      />
                    </label>
                    {row.format === 'paste' && (
                      <label>
                        正文
                        <Textarea
                          rows={8}
                          required
                          value={row.text}
                          onChange={(e) =>
                            edit(row.key, { text: e.target.value })
                          }
                        />
                      </label>
                    )}
                  </>
                )}
                {row.message && <p role="status">{row.message}</p>}
              </div>
            ))}
          </section>
          <aside className={area}>
            <h2 className="font-semibold">2　确认来源与用途</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                署名
                <Input required name="author" placeholder="作者或机构" />
              </label>
              <label>
                主题
                <Input name="topic" placeholder="选填" />
              </label>
            </div>
            <NativeSelect
              aria-label="用途"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value as typeof purpose)}
            >
              {purposes.map((key) => (
                <option key={key} value={key}>
                  {purposeNames[key]}
                </option>
              ))}
            </NativeSelect>
            <label>
              <input type="checkbox" required />{' '}
              已获存储许可，确认不含家庭档案或私聊
            </label>
            {qa && (
              <label>
                <input type="checkbox" name="embedding" /> 允许远程向量化
              </label>
            )}
            {qa && (
              <label>
                <input type="checkbox" name="rerank" /> 允许远程重排
              </label>
            )}
            {purpose !== 'internal' && (
              <label>
                <input type="checkbox" name="generation" /> 允许模型处理所选原文
              </label>
            )}
            <NativeSelect
              aria-label="专业复核"
              value={review}
              onChange={(e) => setReview(e.target.value as typeof review)}
            >
              <option value="ordinary">普通资料，无需专业复核</option>
              <option value="pending">需要专业复核，尚未完成</option>
              <option value="reviewed">已完成专业复核</option>
            </NativeSelect>
            {review === 'reviewed' && (
              <Input required name="reviewBasis" placeholder="复核人及依据" />
            )}
            <details>
              <summary>补充整份资料的月龄依据（选填）</summary>
              <div className="mt-3 grid gap-3">
                <RangeInputs />
                <Input name="basis" placeholder="注明出处与原文位置" />
              </div>
            </details>
            <p className="text-sm text-muted-foreground">
              仅导入当前来源，同批资料共用署名和授权。缺少许可或适龄依据的片段不会用于问答。
            </p>
            {m.error && <p role="alert">{m.error}</p>}
            <Button type="submit" disabled={!currentItems.some((i) => !i.done)}>
              {m.pending ? '正在接收…' : '确认导入'}
            </Button>
          </aside>
        </fieldset>
      </form>
    </section>
  );
}
