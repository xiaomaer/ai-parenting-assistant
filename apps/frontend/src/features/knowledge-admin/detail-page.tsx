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
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { useMutation, usePageData } from '@/features/children/use-page-data';
import { categories, type KnowledgeSourceDetail } from '@parenting/contracts';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { adminApi, adminBase, adminChanged, refreshAdmin } from './api';
import { discoveryCategories, discoveryStatusLabel } from './form-model';
import { PageState } from './ui';

export function KnowledgeDetailPage() {
  const { id } = useParams();
  const detail = usePageData<KnowledgeSourceDetail>(
    id ? `${adminBase}/sources/${encodeURIComponent(id)}` : null,
    adminChanged,
  );
  const [reason, setReason] = useState('');
  const [withdraw, setWithdraw] = useState(false);
  const action = useMutation();
  const navigate = useNavigate();
  const value = detail.data;
  const selectedCategories = discoveryCategories(value?.manifest ?? {});
  return (
    <section className="flex min-w-0 flex-col gap-5">
      <Link to="/admin/knowledge" className="text-sm text-primary">
        返回资料库
      </Link>
      <PageState {...detail} />
      {value ? (
        <>
          <h2 className="break-words text-xl font-medium">
            {value.source.title}
          </h2>
          <p className="text-sm text-muted-foreground">
            {value.source.sourceId} · 当前版本{' '}
            {value.source.currentVersion ?? '无'} · 状态版本{' '}
            {value.source.revision}
          </p>
          <ul className="list-inside list-disc text-sm">
            {value.source.readiness.reasons.length ? (
              value.source.readiness.reasons.map((text) => (
                <li key={text}>{text}</li>
              ))
            ) : (
              <li>具备参与检索的资格；不保证任意问题命中或个体适用。</li>
            )}
          </ul>
          {value.source.status === 'active' && value.manifest ? (
            <section className="flex flex-wrap items-center justify-between gap-3 border-y py-4">
              <div className="flex flex-col gap-1">
                <h3 className="font-medium">用于发现</h3>
                <p className="text-sm text-muted-foreground">
                  {discoveryStatusLabel(value.manifest)}
                  {categories
                    .filter(({ id }) => selectedCategories.includes(id))
                    .map(({ label }) => ` · ${label}`)}
                </p>
              </div>
              <Button asChild variant="outline">
                <Link
                  to={`/admin/knowledge/import?source=${encodeURIComponent(value.source.sourceId)}&purpose=discovery`}
                >
                  设置发现展示
                </Link>
              </Button>
            </section>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {value.source.status === 'active' && value.source.hash ? (
              <Button
                disabled={action.pending}
                onClick={() => {
                  void action.perform(async () => {
                    await adminApi.index(
                      value.source.sourceId,
                      value.source.hash!,
                    );
                    refreshAdmin();
                    navigate('/admin/knowledge/jobs');
                    return true;
                  });
                }}
              >
                建立 / 检查当前索引
              </Button>
            ) : null}
            {value.manifest ? (
              <Button asChild variant="outline">
                <Link
                  to={`/admin/knowledge/import?source=${value.source.sourceId}`}
                >
                  以此内容创建新版本
                </Link>
              </Button>
            ) : null}
            <Button
              disabled={action.pending || value.source.status !== 'active'}
              variant="outline"
              onClick={() => setWithdraw(true)}
            >
              撤下资料
            </Button>
            {value.manifest ? (
              <Button
                variant="outline"
                onClick={() => {
                  const url = URL.createObjectURL(
                    new Blob([JSON.stringify(value.manifest, null, 2)], {
                      type: 'application/json',
                    }),
                  );
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = `${value.source.sourceId}.json`;
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                导出清单
              </Button>
            ) : null}
          </div>
          {action.error ? (
            <FeedbackAlert type="error" title="操作未完成">
              {action.error}
            </FeedbackAlert>
          ) : null}
          <section className="flex flex-col gap-3">
            <h3 className="font-medium">获准正文与限制</h3>
            {value.manifest ? (
              <>
                <p className="whitespace-pre-wrap break-words">
                  {String(
                    value.manifest.chineseText ??
                      value.manifest.originalText ??
                      '',
                  )}
                </p>
                <p className="text-sm text-muted-foreground">
                  {String(value.manifest.limitations ?? '')}
                </p>
                <p className="break-all text-sm">
                  来源：{String(value.manifest.url ?? '')}
                </p>
              </>
            ) : (
              <p>正文已清除或无法核验，不能预览或导出。</p>
            )}
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="font-medium">版本记录</h3>
            {value.versions.map((version) => (
              <p className="break-all text-sm" key={version.version}>
                {version.version} ·{' '}
                {version.purged
                  ? '正文已清除'
                  : new Date(version.importedAt).toLocaleString('zh-CN', {
                      timeZone: 'Asia/Shanghai',
                    })}
                <br />
                <span className="text-xs text-muted-foreground">
                  {version.hash}
                </span>
              </p>
            ))}
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="font-medium">依赖与撤下影响</h3>
            <p className="text-sm break-words">
              依赖本资料的来源（含传递依赖）：
              {value.dependents.join('、') || '无'}
            </p>
            <details>
              <summary>查看用途、复核与完整清单</summary>
              <pre className="mt-3 whitespace-pre-wrap break-all text-xs">
                {JSON.stringify(value.manifest, null, 2)}
              </pre>
            </details>
          </section>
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
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={action.pending}
                  onClick={() => setWithdraw(false)}
                >
                  取消
                </Button>
                <Button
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
      ) : null}
    </section>
  );
}
