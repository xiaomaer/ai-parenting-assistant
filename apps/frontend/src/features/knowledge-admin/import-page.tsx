import { usePageData } from '@/features/children/use-page-data';
import type { KnowledgeSourceDetail } from '@parenting/contracts';
import { Link, useSearchParams } from 'react-router';
import { adminBase } from './api';
import { ManifestEditor } from './manifest-editor';
import { AdminNotice, PageState } from './ui';

export function KnowledgeImportPage() {
  const [params] = useSearchParams();
  const source = params.get('source');
  const discovery = params.get('purpose') === 'discovery';
  const initial = usePageData<KnowledgeSourceDetail>(
    source ? `${adminBase}/sources/${encodeURIComponent(source)}` : null,
  );
  if (source && (initial.loading || initial.error))
    return <PageState {...initial} />;
  if (
    discovery &&
    (initial.data?.source.status !== 'active' || !initial.data.manifest)
  )
    return (
      <AdminNotice title="此资料的共享展示设置不可编辑">
        <Link
          className="text-primary underline"
          to={
            source
              ? `/admin/knowledge/sources/${encodeURIComponent(source)}`
              : '/admin/knowledge'
          }
        >
          {source ? '返回资料详情' : '返回资料库'}
        </Link>
      </AdminNotice>
    );
  return (
    <section className="flex flex-col gap-5">
      <h2 className="text-lg font-medium">
        {discovery ? '设置发现展示' : '新增 / 导入'}
      </h2>
      {source && !discovery ? (
        <p className="text-sm text-muted-foreground">
          已复制获准内容；请修改为新版本，并重新核对用途及批准记录。
        </p>
      ) : null}
      <ManifestEditor
        key={`${source ?? 'new'}:${discovery ? 'discovery' : 'import'}`}
        initial={initial.data?.manifest ?? undefined}
        discoveryRevision={
          discovery ? initial.data?.source.revision : undefined
        }
      />
    </section>
  );
}
