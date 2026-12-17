import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';
import { usePageData } from '@/features/children/use-page-data';
import type { KnowledgeSourceDetail } from '@parenting/contracts';
import { Link, useSearchParams } from 'react-router';
import { adminBase } from './api';
import { ManifestEditor } from './manifest-editor';
import { sourcePath } from './source-ui';
import { AdminNotice, PageHeading, PageState } from './ui';

export function KnowledgeImportPage() {
  const [params] = useSearchParams();
  const source = params.get('source');
  const discovery = params.get('purpose') === 'discovery';
  const initial = usePageData<KnowledgeSourceDetail>(
    source ? sourcePath(source) : null,
  );
  const title = discovery
    ? '设置发现展示'
    : source
      ? '创建新版本'
      : '新增 / 导入资料';
  const unavailable =
    source && !initial.loading && !initial.error && !initial.data?.manifest;
  return (
    <section>
      <PageHeading title={title}>
        <Button variant="ghost" size="sm" asChild>
          <Link to={source ? sourcePath(source) : adminBase}>
            <ArrowLeft aria-hidden />
            {source ? '返回资料详情' : '返回资料库'}
          </Link>
        </Button>
      </PageHeading>
      {initial.loading || initial.error ? (
        <PageState {...initial} />
      ) : discovery &&
        (initial.data?.source.status !== 'active' || !initial.data.manifest) ? (
        <AdminNotice title="此资料的共享展示设置不可编辑">
          请返回详情核对当前资料状态。
        </AdminNotice>
      ) : unavailable ? (
        <AdminNotice title="无法复制原版本">
          正文已清除或无法核验，请返回资料库新增资料。
        </AdminNotice>
      ) : (
        <ManifestEditor
          key={`${source ?? 'new'}:${discovery ? 'discovery' : 'import'}`}
          initial={initial.data?.manifest ?? undefined}
          discoveryRevision={
            discovery ? initial.data?.source.revision : undefined
          }
        />
      )}
    </section>
  );
}
