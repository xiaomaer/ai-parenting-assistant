import { Eye, Info } from 'lucide-react';
import { getValue, parseKnowledgeFile } from './form-model';
import birds from './reading-birds.svg';
import { heading, panel } from './ui';

function readDraft(json: string) {
  try {
    return parseKnowledgeFile(json, new TextEncoder().encode(json).length);
  } catch {
    return null;
  }
}

export function ManifestPreview({
  data,
  json,
  discovery,
}: {
  data: Record<string, unknown>;
  json: string | null;
  discovery: boolean;
}) {
  const draft = json === null ? data : readDraft(json);
  const text = draft
    ? getValue(draft, 'chineseText') || getValue(draft, 'originalText')
    : '';
  const length = Array.from(text).length;
  const min = draft && getValue(draft, 'age.minMonths');
  const max = draft && getValue(draft, 'age.maxMonths');
  return (
    <aside className="grid min-w-0 gap-4 lg:sticky lg:top-5 lg:gap-5">
      <section className={`${panel} p-4 sm:p-6`}>
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className={`${heading} flex items-center gap-2`}>
            <Eye aria-hidden className="size-5 text-primary" />
            短卡预览
          </h2>
          {draft && (
            <span
              className={`text-xs tabular-nums ${length > 800 ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {length} / 800 字符
            </span>
          )}
        </div>
        {draft ? (
          <>
            <div className="relative overflow-hidden rounded-xl bg-secondary/60 p-4 pb-20">
              <h3 className="font-semibold">
                {getValue(draft, 'title') || '待填写标题'}
              </h3>
              <p
                className={`mt-2 line-clamp-5 text-sm leading-6 whitespace-pre-wrap ${text ? '' : 'text-muted-foreground'}`}
              >
                {text || '填写正文后，可在这里预览短卡。'}
              </p>
              <img
                src={birds}
                alt=""
                className="absolute right-0 bottom-0 w-32"
              />
            </div>
            {length > 800 && (
              <p className="mt-3 text-sm text-destructive">
                正文超过 800 个字符，无法作为完整短卡展示。
              </p>
            )}
            <dl className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm [&_dd]:text-right [&_dt]:text-muted-foreground">
              <dt>适用月龄</dt>
              <dd>{min && max ? `${min}–${max} 个月` : '未填写'}</dd>
              <dt>主题</dt>
              <dd>
                {Array.isArray(draft.topics) && draft.topics.length
                  ? draft.topics.join('、')
                  : '未填写'}
              </dd>
              <dt>内容版本</dt>
              <dd>{getValue(draft, 'version') || '未填写'}</dd>
            </dl>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            请检查 JSON 格式和文件大小，解析成功后会显示预览。
          </p>
        )}
      </section>
      <section className={`${panel} p-4 sm:p-6`}>
        <h2 className="flex items-center gap-2 font-semibold">
          <Info className="size-[18px] text-primary" aria-hidden />
          {discovery ? '发布说明' : '导入说明'}
        </h2>
        <ul className="mt-3 list-disc space-y-2 pl-4 text-sm leading-relaxed text-muted-foreground marker:text-primary">
          <li>草稿仅保留在当前页面，预检不会写入资料库或调用模型。</li>
          <li>
            {discovery
              ? '正文、月龄和检索片段沿用当前版本。发布后会立即切换版本。'
              : '确认导入会立即切换当前版本，相关依赖与历史引用可能失效。'}
          </li>
          <li>新版本建立索引后才能参与问答。建立索引会使用现有额度。</li>
        </ul>
      </section>
    </aside>
  );
}
