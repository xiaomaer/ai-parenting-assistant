import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  categories,
  type FeatureInfo,
  type FeatureFields,
  type FeaturePage,
  type SourceDetail,
  type Passage,
  type FeatureDraft,
} from '@parenting/contracts';
import { useMutation, usePageData } from '@/features/children/use-page-data';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { contextRequest } from '@/lib/context-api';
import { adminBase } from './api';
import { area, line, months, Pages, usePoll } from './library-ui';
import { PageHeading, PageState } from './ui';

const base = adminBase + '/features';
const empty: FeatureFields = {
  title: '',
  author: '',
  origin: '',
  text: '',
  displayBasis: '',
  reviewBasis: '',
  age: null,
  categories: [],
  qa: false,
  discover: false,
};

function channels(a: FeatureFields) {
  return [a.qa && 'AI 问答', a.discover && '发现'].filter(Boolean).join('、');
}

export function FeaturesPage() {
  const { id } = useParams();
  const [q, set] = useSearchParams();
  const list = usePageData<FeaturePage>(id ? null : base + '?' + q);
  const feature = usePageData<FeatureInfo>(
    id && id !== 'new' ? base + '/' + id : null,
  );
  const source = usePageData<SourceDetail>(
    id === 'new' && q.has('source')
      ? adminBase + '/sources/' + q.get('source') + '?chunkId=' + q.get('chunk')
      : null,
  );
  usePoll(!!feature.data?.publishing, feature.reload);
  if (id) {
    if (id !== 'new' && !feature.data) return <PageState {...feature} />;
    if (q.has('source') && !source.data) return <PageState {...source} />;
    const passage =
      feature.data?.passage ??
      source.data?.items.find((p) => p.id === q.get('chunk')) ??
      null;
    return (
      <Editor
        key={id + q.toString() + feature.data?.revision}
        feature={feature.data}
        passage={passage}
        source={source.data}
        extract={q.has('extract')}
      />
    );
  }
  return (
    <section>
      <PageHeading title="精选知识">
        <Button asChild>
          <Link to={base + '/new'}>新建精选</Link>
        </Button>
      </PageHeading>
      <div className={area}>
        <NativeSelect
          aria-label="用途筛选"
          value={q.get('filter') ?? ''}
          onChange={(e) =>
            set(e.target.value ? { filter: e.target.value } : {})
          }
        >
          <option value="">全部精选</option>
          <option value="draft">有草稿</option>
          <option value="qa">已用于问答</option>
          <option value="discover">已用于发现</option>
        </NativeSelect>
        <PageState {...list} />
        {list.data?.items.map((row) => (
          <Link
            className="grid gap-2 border-t pt-4 sm:grid-cols-[1fr_auto]"
            key={row.id}
            to={base + '/' + row.id}
          >
            <strong>{(row.draft ?? row.live)?.title || '未命名精选'}</strong>
            <span>
              {row.draft && '有草稿　'}
              {row.live ? '已用于' + channels(row.live) : '未发布'}
            </span>
          </Link>
        ))}
        {list.data?.total === 0 && (
          <p>还没有匹配的精选。可直接手写，或从资料库选择原文。</p>
        )}
        <Pages
          offset={Number(q.get('offset') ?? 0)}
          total={list.data?.total ?? 0}
          onPage={(n) => {
            q.set('offset', String(n));
            set(q);
          }}
        />
      </div>
    </section>
  );
}

function Editor({
  feature,
  source,
  passage,
  extract,
}: {
  feature: FeatureInfo | null;
  source: SourceDetail | null;
  passage: Passage | null;
  extract: boolean;
}) {
  const m = useMutation();
  const navigate = useNavigate();
  const [record, setRecord] = useState(feature);
  const [method, setMethod] = useState<FeatureDraft['method']>(
    feature?.method ?? (passage ? 'excerpt' : 'original'),
  );
  const initial = feature?.draft ??
    feature?.live ?? {
      ...empty,
      title: source?.source.title ?? '',
      author: source?.source.author ?? '',
      origin: source?.source.origin ?? '',
      text: passage?.text ?? '',
      age: passage?.age ?? null,
    };
  const [a, set] = useState<FeatureFields>(initial);
  const [min, setMin] = useState(String(initial.age?.minMonths ?? ''));
  const [max, setMax] = useState(String(initial.age?.maxMonths ?? ''));
  const [topic, setTopic] = useState(source?.source.topic || initial.title);
  const [notice, note] = useState('');
  const age =
    min !== '' && max !== ''
      ? { minMonths: Number(min), maxMonths: Number(max) }
      : null;
  const length = Array.from(a.text).length;

  function change(patch: Partial<FeatureFields>) {
    set((prev) => ({ ...prev, ...patch }));
    note('');
  }

  async function generate() {
    if (!passage) return;
    const result = await contextRequest<
      Pick<FeatureFields, 'title' | 'text' | 'age' | 'categories'>
    >(base + '/extract', {
      method: 'POST',
      timeoutMs: 95000,
      body: { chunkId: passage.id, topic },
    });
    change(result);
    setMin(String(result.age?.minMonths ?? ''));
    setMax(String(result.age?.maxMonths ?? ''));
    setMethod('extract');
  }

  async function save(publish: boolean) {
    if ((min === '') !== (max === '') || (age && age.minMonths > age.maxMonths))
      throw Error('请完整填写有效月龄范围');
    if (
      publish &&
      (!channels(a) ||
        !a.title.trim() ||
        !a.author.trim() ||
        !a.origin.trim() ||
        !age ||
        !a.text.trim() ||
        length > 800 ||
        (a.discover && (!a.categories.length || !a.displayBasis.trim())))
    )
      throw Error('请检查标题、正文、署名、出处、月龄、用途及展示依据');
    if (
      publish &&
      !confirm(
        '确认已获得所需处理与展示许可，发布至' +
          channels(a) +
          '，适用 ' +
          months(age) +
          '？',
      )
    )
      return;
    const fields = { ...a, age };
    const saved = await contextRequest<FeatureInfo>(
      record ? base + '/' + record.id + '/draft' : base,
      {
        method: record ? 'PUT' : 'POST',
        body: record
          ? { fields, revision: record.revision }
          : { method, chunkId: passage?.id ?? null, fields },
      },
    );
    setRecord(saved);
    note('草稿已保存');
    if (!publish) return;
    try {
      const current = await contextRequest<FeatureInfo>(
        base + '/' + saved.id + '/publish',
        {
          method: 'POST',
          timeoutMs: 96000,
          body: {
            draftId: saved.draftId,
            revision: saved.revision,
            confirmed: true,
            requestKey: crypto.randomUUID(),
          },
        },
      );
      setRecord(current);
      note('已发布至' + channels(a));
    } catch (error) {
      const current = await contextRequest<FeatureInfo>(base + '/' + saved.id);
      setRecord(current);
      if (current.liveId === saved.draftId) {
        note('已发布至' + channels(a));
        return;
      }
      if (current.publishing) {
        navigate(base + '/' + saved.id, { replace: true });
        return;
      }
      throw error;
    }
  }

  async function stop() {
    if (!record || !confirm('确认停止该篇精选的问答和发现用途？')) return;
    setRecord(
      await contextRequest<FeatureInfo>(base + '/' + record.id + '/stop', {
        method: 'POST',
        body: { revision: record.revision },
      }),
    );
    note('已停止使用，保留草稿');
  }

  return (
    <section>
      <PageHeading title={record ? '编辑精选' : '新建精选'}>
        <Button asChild variant="outline">
          <Link to={base}>全部精选</Link>
        </Button>
      </PageHeading>
      <fieldset
        disabled={m.pending || record?.publishing}
        className="grid min-w-0 items-start gap-5 lg:grid-cols-[1.2fr_1fr]"
      >
        <section className={area}>
          {!passage && !record && (
            <p>
              手写原创 ·{' '}
              <Link className="underline" to={adminBase}>
                从资料库选择片段摘录或提炼
              </Link>
            </p>
          )}
          {passage && source?.source.generation && !record && (
            <div className="grid gap-3 rounded-lg bg-muted p-3">
              <label>
                提炼主题
                <Input
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                />
              </label>
              <Button
                variant={extract ? 'default' : 'outline'}
                disabled={!topic.trim()}
                onClick={() => void m.perform(generate)}
              >
                根据所选原文提炼一篇
              </Button>
            </div>
          )}
          <label>
            标题
            <Input
              value={a.title}
              onChange={(e) => change({ title: e.target.value })}
            />
          </label>
          <label>
            正文 · {length} / 800
            <Textarea
              rows={8}
              value={a.text}
              onChange={(e) => change({ text: e.target.value })}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              署名
              <Input
                value={a.author}
                onChange={(e) => change({ author: e.target.value })}
              />
            </label>
            <label>
              出处
              <Input
                value={a.origin}
                onChange={(e) => change({ origin: e.target.value })}
              />
            </label>
            <label>
              最小月龄
              <Input
                type="number"
                min={0}
                max={72}
                value={min}
                onChange={(e) => setMin(e.target.value)}
              />
            </label>
            <label>
              最大月龄
              <Input
                type="number"
                min={0}
                max={72}
                value={max}
                onChange={(e) => setMax(e.target.value)}
              />
            </label>
          </div>
          <label>
            专业复核依据（涉及健康、安全时填写）
            <Input
              value={a.reviewBasis}
              onChange={(e) => change({ reviewBasis: e.target.value })}
            />
          </label>
          <div className={line}>
            <label>
              <input
                type="checkbox"
                disabled={!!passage && !passage.qa}
                checked={a.qa}
                onChange={(e) => change({ qa: e.target.checked })}
              />{' '}
              用于 AI 问答
            </label>
            <label>
              <input
                type="checkbox"
                checked={a.discover}
                onChange={(e) => change({ discover: e.target.checked })}
              />{' '}
              用于发现
            </label>
          </div>
          {a.discover && (
            <>
              <div className={line}>
                {categories.map((c) => (
                  <label key={c.id}>
                    <input
                      type="checkbox"
                      checked={a.categories.includes(c.id)}
                      onChange={(e) =>
                        change({
                          categories: e.target.checked
                            ? [...a.categories, c.id]
                            : a.categories.filter((id) => id !== c.id),
                        })
                      }
                    />{' '}
                    {c.label}
                  </label>
                ))}
              </div>
              <label>
                展示依据
                <Input
                  value={a.displayBasis}
                  onChange={(e) => change({ displayBasis: e.target.value })}
                />
              </label>
            </>
          )}
          {record?.live && (
            <p>
              当前生效 · {record.live.title} · {channels(record.live)}
            </p>
          )}
          <div className={line}>
            <Button
              variant="outline"
              onClick={() => void m.perform(() => save(false))}
            >
              保存草稿
            </Button>
            <Button onClick={() => void m.perform(() => save(true))}>
              确认发布
            </Button>
            {record?.live && (
              <Button variant="ghost" onClick={() => void m.perform(stop)}>
                停止使用
              </Button>
            )}
          </div>
          <p role="status">
            {record?.publishing
              ? '发布处理中…'
              : m.pending
                ? '正在处理…'
                : notice}
          </p>
          {m.error && (
            <p role="alert" className="text-destructive">
              {m.error}
            </p>
          )}
        </section>
        <aside className="grid min-w-0 gap-5">
          <div className={area}>
            <p className="text-sm text-muted-foreground">
              家长视角预览 · {months(age)}
            </p>
            <h2 className="text-xl font-semibold">{a.title || '精选标题'}</h2>
            <small>
              {a.author}　
              {categories
                .filter((c) => a.categories.includes(c.id))
                .map((c) => c.label)
                .join(' · ')}
            </small>
            <p className="whitespace-pre-wrap leading-8">{a.text}</p>
          </div>
          {passage && (
            <div className={area}>
              <strong>
                原文 · {passage.locator.label} · {months(passage.age)}
              </strong>
              <p className="whitespace-pre-wrap leading-7">{passage.text}</p>
            </div>
          )}
        </aside>
      </fieldset>
    </section>
  );
}
