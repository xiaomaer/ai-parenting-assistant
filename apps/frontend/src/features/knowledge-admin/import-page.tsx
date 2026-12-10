import { usePageData } from '@/features/children/use-page-data';
import type { KnowledgeSourceDetail } from '@parenting/contracts';
import { useSearchParams } from 'react-router';
import { adminBase } from './api';
import { ManifestEditor } from './manifest-editor';
import { PageState } from './ui';

export function KnowledgeImportPage() {
  const [params] = useSearchParams();
  const source = params.get('source');
  const initial = usePageData<KnowledgeSourceDetail>(
    source ? `${adminBase}/sources/${encodeURIComponent(source)}` : null,
  );
  if (source && (initial.loading || initial.error))
    return <PageState {...initial} />;
  return (
    <section className="flex flex-col gap-5">
      <h2 className="text-lg font-medium">新增 / 导入</h2>
      {source ? (
        <p className="text-sm text-muted-foreground">
          已复制获准内容；请修改为新版本，并重新核对用途及批准记录。
        </p>
      ) : null}
      <ManifestEditor
        key={source ?? 'new'}
        initial={initial.data?.manifest ?? undefined}
      />
    </section>
  );
}
