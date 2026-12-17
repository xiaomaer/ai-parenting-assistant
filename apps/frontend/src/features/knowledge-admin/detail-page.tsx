import { FeedbackAlert } from '@/components/feedback-alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { useMutation, usePageData } from '@/features/children/use-page-data';
import { categories, type KnowledgeSourceDetail } from '@parenting/contracts';
import {
  ArchiveX,
  ChevronRight,
  ChevronDown,
  Download,
  Plus,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { adminApi, adminBase, adminChanged, refreshAdmin } from './api';
import { DetailContent } from './detail-content';
import {
  discoveryCategories,
  discoveryStatusLabel,
  getValue,
} from './form-model';
import { Check, SourceIcon, SourceStatus, sourcePath } from './source-ui';
import { heading, panel, PageState, Status } from './ui';

function exportManifest({ manifest, source }: KnowledgeSourceDetail) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `${source.sourceId}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function KnowledgeDetailPage() {
  const { id } = useParams();
  const detail = usePageData<KnowledgeSourceDetail>(
    id ? sourcePath(id) : null,
    adminChanged,
  );
  return (
    <section>
      <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
        <Link
          to={adminBase}
          className="text-primary-emphasis hover:underline"
          aria-label="返回资料库"
        >
          资料库
        </Link>
        <ChevronRight aria-hidden className="size-4" />
        <h1 tabIndex={-1}>资料详情</h1>
      </div>
      <PageState {...detail} />
      {detail.data && <SourceDetail key={id} value={detail.data} />}
    </section>
  );
}

function SourceDetail({ value }: { value: KnowledgeSourceDetail }) {
  const [reason, setReason] = useState('');
  const [withdraw, setWithdraw] = useState(false);
  const action = useMutation();
  const navigate = useNavigate();
  const { source, manifest } = value;
  const { readiness, hash } = source;
  const active = source.status === 'active';
  const edit = `${adminBase}/import?source=${encodeURIComponent(source.sourceId)}`;
  const selected = discoveryCategories(manifest ?? {});
  const discovery = manifest && getValue(manifest, 'discovery.status');
  const box = `${panel} p-4 sm:p-6`;
  const footer = 'mt-4 flex justify-end border-t pt-4';
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4 sm:mb-7">
        <div className="flex min-w-0 flex-1 basis-72 items-center gap-3 sm:gap-4">
          <SourceIcon source={source} large />
          <div className="min-w-0">
            <h2 className="text-[22px] font-semibold sm:text-[26px]">
              {source.title}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
              {source.sourceId}　·　当前版本 {source.currentVersion ?? '无'}
              　·　状态版本 {source.revision}
            </p>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap justify-end gap-2 sm:gap-3">
          {(active || manifest) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  更多操作
                  <ChevronDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {manifest && (
                  <DropdownMenuItem onSelect={() => exportManifest(value)}>
                    <Download />
                    导出清单
                  </DropdownMenuItem>
                )}
                {active && (
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={action.pending}
                    onSelect={() => {
                      action.clearError();
                      setWithdraw(true);
                    }}
                  >
                    <ArchiveX />
                    撤下资料
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {manifest && (
            <Button asChild>
              <Link to={edit}>
                <Plus aria-hidden />
                创建新版本
              </Link>
            </Button>
          )}
        </div>
      </div>
      {action.error && !withdraw && (
        <FeedbackAlert type="error" title="操作未完成">
          {action.error}
        </FeedbackAlert>
      )}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_32%] lg:gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <DetailContent value={value} />
        <aside className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-1 lg:gap-5">
          <section className={box}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={heading}>问答资格</h2>
              <SourceStatus source={source} />
            </div>
            {active && (
              <dl className="my-4 grid grid-cols-[1fr_auto] gap-y-3 text-sm [&_dt]:text-muted-foreground">
                <dt>当前索引</dt>
                <dd>
                  <Check ok={readiness.indexed} yes="完整" no="未完成" />
                </dd>
                <dt>完整短卡</dt>
                <dd>
                  <Check ok={readiness.completeCard} yes="合格" no="不合格" />
                </dd>
                <dt>用途与依赖</dt>
                <dd>
                  <Check ok={readiness.purposes} yes="通过" no="未通过" />
                </dd>
              </dl>
            )}
            {readiness.reasons.length ? (
              <ul className="mt-4 list-disc space-y-1 pl-4 text-[13px] leading-relaxed text-muted-foreground">
                {readiness.reasons.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            ) : readiness.eligible ? (
              <p className="text-[13px] leading-relaxed text-muted-foreground">
                可参与检索，不保证命中或个体适用。
              </p>
            ) : null}
            {active && hash && (
              <div className={footer}>
                <Button
                  variant="outline"
                  disabled={action.pending}
                  onClick={() =>
                    void action.perform(async () => {
                      await adminApi.index(source.sourceId, hash);
                      refreshAdmin();
                      navigate(adminBase + '/jobs');
                      return true;
                    })
                  }
                >
                  <RefreshCw aria-hidden />
                  {readiness.indexed ? '检查当前索引' : '建立当前索引'}
                </Button>
              </div>
            )}
          </section>
          {active && manifest && (
            <section className={box}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className={heading}>发现展示</h2>
                <Status
                  tone={
                    discovery === 'allowed'
                      ? 'success'
                      : discovery === 'unknown'
                        ? 'warning'
                        : 'neutral'
                  }
                >
                  {discoveryStatusLabel(manifest)}
                </Status>
              </div>
              <div className="mt-4 flex justify-between gap-3 text-sm">
                <span className="shrink-0 text-muted-foreground">展示分类</span>
                <span>
                  {categories
                    .filter((c) => selected.includes(c.id))
                    .map((c) => c.label)
                    .join('、') || '未设置'}
                </span>
              </div>
              <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
                获准后，符合分类和月龄条件的登录用户可在「发现」中浏览。
              </p>
              <div className={footer}>
                <Button asChild variant="outline">
                  <Link to={edit + '&purpose=discovery'}>
                    <Settings2 aria-hidden />
                    设置发现展示
                  </Link>
                </Button>
              </div>
            </section>
          )}
        </aside>
      </div>
      <Dialog open={withdraw} onOpenChange={setWithdraw}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认撤下资料</DialogTitle>
            <DialogDescription>
              当前来源和不再满足依赖的资料将不可用，相关历史引用会失效。正文按既有保留策略处理。
            </DialogDescription>
          </DialogHeader>
          <p className="break-words text-sm">
            受影响来源：{value.dependents.join('、') || '没有依赖来源'}
          </p>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="withdraw-reason">撤下原因</FieldLabel>
              <Textarea
                id="withdraw-reason"
                value={reason}
                maxLength={500}
                onChange={(event) => setReason(event.target.value)}
              />
            </Field>
          </FieldGroup>
          {action.error && (
            <FeedbackAlert type="error" title="操作未完成">
              {action.error}
            </FeedbackAlert>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={action.pending}
              onClick={() => setWithdraw(false)}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={action.pending || !reason.trim()}
              onClick={() => {
                void action.perform(async () => {
                  await adminApi.withdraw(
                    value.source.sourceId,
                    value.source.revision,
                    reason,
                  );
                  setWithdraw(false);
                  refreshAdmin();
                  return true;
                });
              }}
            >
              确认撤下
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
