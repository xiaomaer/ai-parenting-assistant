import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { purposes, type SourceSummary } from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { useMutation, usePageData } from '@/features/children/use-page-data';
import { contextRequest } from '@/lib/context-api';
import { adminBase } from './api';
import { area, line, purposeNames, RangeInputs, readAge } from './library-ui';
import { PageHeading, PageState } from './ui';

export function SourceEditPage() {
  const { id } = useParams();
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const path = adminBase + '/sources/' + id;
  const state = usePageData<{ source: SourceSummary; text: string }>(
    path + '/edit',
  );
  const m = useMutation();
  const cancel = (
    <Button variant="outline" asChild>
      <Link to={path + '?' + query}>取消编辑</Link>
    </Button>
  );
  if (!state.data)
    return (
      <section>
        <PageHeading title="编辑资料">{cancel}</PageHeading>
        <PageState {...state} />
      </section>
    );
  const { source, text } = state.data;

  async function save(form: FormData) {
    const age = readAge(form);
    const ageBasis = String(form.get('ageBasis')).trim();
    if (age && !ageBasis) throw Error('请注明月龄依据，或清空月龄范围');
    const body = String(form.get('text'));
    if (!body.trim()) throw Error('正文不能为空');
    const changed = body !== text;
    if (
      !confirm(
        [
          '保存后将重新处理资料，并下架关联精选。',
          changed &&
            '请确认已核对全文并获存储许可。修改后的正文将按纯文本重新分段，原文件定位不再适用。',
          changed &&
            source.review === 'reviewed' &&
            '修改后的正文需要重新进行专业复核。',
          '确认保存？',
        ]
          .filter(Boolean)
          .join('\n'),
      )
    )
      return;
    await contextRequest(path + '/actions', {
      method: 'POST',
      timeoutMs: 90000,
      body: {
        action: 'edit',
        revision: source.revision,
        title: form.get('title'),
        author: form.get('author'),
        origin: form.get('origin'),
        topic: form.get('topic'),
        purpose: form.get('purpose'),
        age,
        ageBasis,
        ...(changed ? { text: body } : {}),
      },
    });
    navigate(path, { replace: true });
  }

  return (
    <section>
      <PageHeading title="编辑资料" stackOnMobile>
        <div className={line + ' justify-end sm:shrink-0'}>
          {!m.pending && cancel}
          <Button type="submit" form="source-edit" disabled={m.pending}>
            {m.pending ? '正在保存…' : '保存并重新处理'}
          </Button>
        </div>
      </PageHeading>
      {m.error && <p role="alert">{m.error}</p>}
      <form
        id="source-edit"
        key={source.id}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void m.perform(() => save(form));
        }}
      >
        <fieldset
          disabled={m.pending}
          className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]"
        >
          <div className={area}>
            <label>
              标题
              <Input
                required
                name="title"
                defaultValue={source.title}
                maxLength={300}
              />
            </label>
            <label>
              完整正文
              <Textarea
                required
                name="text"
                defaultValue={text}
                className="h-[50svh] min-h-72 field-sizing-fixed leading-7"
              />
            </label>
            <p className="text-sm text-muted-foreground">
              用空行分隔段落。仅修改资料信息会保留原文件定位，修改正文后按纯文本重新分段。
            </p>
          </div>
          <aside className={area}>
            <h2 className="font-semibold">来源与用途</h2>
            <label>
              署名
              <Input
                required
                name="author"
                defaultValue={source.author}
                maxLength={300}
              />
            </label>
            <label>
              原作出处
              <Input
                required
                name="origin"
                defaultValue={source.origin}
                maxLength={2048}
              />
            </label>
            <label>
              主题
              <Input name="topic" defaultValue={source.topic} maxLength={300} />
            </label>
            <label>
              用途
              <NativeSelect name="purpose" defaultValue={source.purpose}>
                {purposes.map((key) => (
                  <option key={key} value={key}>
                    {purposeNames[key]}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <RangeInputs age={source.age} />
            <label>
              适龄依据
              <Input
                name="ageBasis"
                defaultValue={source.ageBasis}
                placeholder="注明出处及位置"
                maxLength={300}
              />
            </label>
            <p className="text-sm text-muted-foreground">
              沿用原有处理许可。保存后关联精选将下架。
            </p>
          </aside>
        </fieldset>
      </form>
    </section>
  );
}
