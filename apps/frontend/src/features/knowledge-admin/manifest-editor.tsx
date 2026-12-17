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
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { useMutation } from '@/features/children/use-page-data';
import type { KnowledgePreflight } from '@parenting/contracts';
import {
  ArrowLeft,
  ArrowRight,
  FileJson,
  PenLine,
  Upload,
  ClipboardCheck,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { adminApi, refreshAdmin } from './api';
import {
  createDiscoveryDraft,
  emptyManifest,
  getValue,
  parseDependencies,
  parseKnowledgeFile,
  setValue,
  type EditorField,
} from './form-model';
import { ManifestField } from './manifest-field';
import { ManifestPreview } from './manifest-preview';
import {
  BasicStep,
  PermissionStep,
  ReviewStep,
  StepProgress,
  steps,
} from './manifest-steps';
import { PreflightResult } from './preflight-result';
import { panel } from './ui';

export function ManifestEditor({
  initial,
  discoveryRevision,
}: {
  initial?: Record<string, unknown> | undefined;
  discoveryRevision?: number | undefined;
}) {
  const editingDiscovery = discoveryRevision !== undefined;
  const [data, setData] = useState(() =>
    editingDiscovery && initial
      ? createDiscoveryDraft(initial)
      : (initial ?? emptyManifest()),
  );
  const [mode, setMode] = useState<'form' | 'json'>('form');
  const usesWizard = !editingDiscovery && mode === 'form';
  const [json, setJson] = useState('');
  const [dependencies, setDependencies] = useState(() =>
    JSON.stringify(data.dependencies ?? []),
  );
  const [step, setStep] = useState(0);
  const [report, setReport] = useState<KnowledgePreflight | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [chunkReviewed, setChunkReviewed] = useState(false);
  const [message, setMessage] = useState('');
  const [confirmImport, setConfirmImport] = useState(false);
  const action = useMutation();
  const navigate = useNavigate();
  const editor = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (action.error && !confirmImport)
      feedback.current?.scrollIntoView({ block: 'center' });
  }, [action.error, confirmImport]);
  const fileInput = useRef<HTMLInputElement>(null);
  const finalStep = !usesWizard || step === steps.length - 1;

  function resetCheck() {
    setReport(null);
    setConfirmed(false);
    setMessage('');
    action.clearError();
  }

  function update(path: string, value: unknown) {
    setData((current) => setValue(current, path, value));
    resetCheck();
    if (
      path === 'originalText' ||
      path === 'chineseText' ||
      path.startsWith('age.')
    )
      setChunkReviewed(false);
  }

  const field = (spec: EditorField) => (
    <ManifestField
      key={spec.path}
      spec={spec}
      data={data}
      issues={report?.issues ?? []}
      pending={action.pending}
      onChange={update}
    />
  );

  const fields = { data, field, update };

  function goToStep(index: number) {
    setStep(index);
    editor.current?.focus({ preventScroll: true });
    editor.current?.scrollIntoView({ block: 'start' });
  }

  function formDraft() {
    if (editingDiscovery || (!data.dependencies && dependencies === '[]'))
      return data;
    return { ...data, dependencies: parseDependencies(dependencies) };
  }

  function jsonDraft() {
    return parseKnowledgeFile(json, new TextEncoder().encode(json).length);
  }

  function switchMode(next: 'form' | 'json') {
    if (next === mode) return;
    void action.perform(async () => {
      if (next === 'form') {
        const parsed = jsonDraft();
        setData(parsed);
        setDependencies(JSON.stringify(parsed.dependencies ?? []));
      } else {
        setJson(JSON.stringify(formDraft(), null, 2));
      }
      setMode(next);
      setStep(0);
      setChunkReviewed(false);
      resetCheck();
      return true;
    });
  }

  async function readFile(file: File | undefined) {
    if (!file) return;
    resetCheck();
    await action.perform(async () => {
      if (file.size > 512000) throw new Error('文件不能超过 500 KB');
      const text = await file.text();
      const value = parseKnowledgeFile(text, file.size);
      const formatted = JSON.stringify(value, null, 2);
      setJson(
        new TextEncoder().encode(formatted).length <= 512000 ? formatted : text,
      );
      setChunkReviewed(false);
      setMessage(`已读取 ${file.name}，尚未上传或导入。`);
      return true;
    });
  }

  async function check() {
    setReport(null);
    await action.perform(async () => {
      if (!confirmed)
        throw new Error('请先确认已完成实际复核，并如实填写批准记录');
      const input = mode === 'json' ? jsonDraft() : formDraft();
      if (usesWizard && !chunkReviewed)
        throw new Error('请明确复核展示正文和片段适龄');
      if (editingDiscovery && input.version === initial?.version)
        throw new Error('请填写不同于当前版本的新内容版本');
      const result = await adminApi.preflight(
        input,
        usesWizard
          ? [
              {
                minMonths: Number(getValue(input, 'age.minMonths')),
                maxMonths: Number(getValue(input, 'age.maxMonths')),
              },
            ]
          : undefined,
      );
      if (
        result.valid &&
        editingDiscovery &&
        result.expectedRevision !== discoveryRevision
      )
        throw new Error('资料版本已变化，请返回资料详情后重新设置');
      setReport(result);
      setMessage('');
      return true;
    });
  }

  return (
    <fieldset
      disabled={action.pending}
      className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_32%] lg:gap-6 xl:grid-cols-[minmax(0,1fr)_360px]"
    >
      <div className="flex min-w-0 flex-col gap-5">
        <div
          ref={editor}
          tabIndex={-1}
          className={`${panel} scroll-mt-4 outline-none`}
        >
          {!editingDiscovery && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-7">
              <div
                role="group"
                aria-label="录入方式"
                className="flex gap-1 rounded-lg bg-app-background p-1"
              >
                <Button
                  size="sm"
                  variant={mode === 'form' ? 'secondary' : 'ghost'}
                  aria-pressed={mode === 'form'}
                  onClick={() => switchMode('form')}
                >
                  <PenLine aria-hidden />
                  表单录入
                </Button>
                <Button
                  size="sm"
                  variant={mode === 'json' ? 'secondary' : 'ghost'}
                  aria-pressed={mode === 'json'}
                  onClick={() => switchMode('json')}
                >
                  <FileJson aria-hidden />
                  JSON 导入
                </Button>
              </div>
              <span className="hidden text-[13px] text-muted-foreground sm:inline">
                草稿仅保存在当前页面
              </span>
            </div>
          )}
          {usesWizard && <StepProgress step={step} />}
          <div className="flex min-w-0 flex-col gap-6 p-4 sm:p-7">
            {initial && !editingDiscovery && (
              <p className="rounded-lg bg-app-background p-3 text-sm text-muted-foreground">
                已复制「{getValue(initial, 'title')}」的{' '}
                {getValue(initial, 'version')}{' '}
                版本。请填写新版本并重新核对用途和批准记录。
              </p>
            )}
            {editingDiscovery ? (
              <>
                <details className="rounded-xl border p-4">
                  <summary className="cursor-pointer font-medium">
                    查看当前正文与适用月龄
                  </summary>
                  <p className="mt-3 text-sm text-muted-foreground">
                    {getValue(data, 'title')} ·{' '}
                    {getValue(data, 'age.minMonths')}–
                    {getValue(data, 'age.maxMonths')} 月龄
                  </p>
                  <p className="mt-2 max-h-48 overflow-y-auto text-sm whitespace-pre-wrap">
                    {getValue(data, 'chineseText') ||
                      getValue(data, 'originalText')}
                  </p>
                </details>
                <PermissionStep {...fields} discovery issues={[]} />
              </>
            ) : mode === 'json' ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-dashed border-primary/35 bg-app-background p-4 sm:p-5">
                  <div className="flex items-center gap-3">
                    <FileJson aria-hidden className="size-8 text-primary" />
                    <div>
                      <h2 className="font-semibold">导入已有 JSON</h2>
                      <p className="mt-1 text-[13px] text-muted-foreground">
                        单份清单，最大 500 KB。选择文件将替换下方内容。
                      </p>
                    </div>
                  </div>
                  <input
                    className="hidden"
                    ref={fileInput}
                    id="knowledge-file"
                    type="file"
                    accept=".json,application/json"
                    onChange={(event) => {
                      void readFile(event.target.files?.[0]);
                      event.target.value = '';
                    }}
                  />
                  <div className="ml-auto">
                    <Button
                      variant="outline"
                      onClick={() => fileInput.current?.click()}
                    >
                      <Upload aria-hidden />
                      选择文件
                    </Button>
                  </div>
                </div>
                <Field className="min-w-0 gap-2">
                  <FieldLabel htmlFor="knowledge-json">完整资料清单</FieldLabel>
                  <Textarea
                    id="knowledge-json"
                    value={json}
                    rows={18}
                    spellCheck={false}
                    className="min-h-64 max-h-96 font-mono"
                    onChange={(event) => {
                      setJson(event.target.value);
                      resetCheck();
                    }}
                  />
                  <FieldDescription>
                    也可直接粘贴或编辑 JSON。预检保留原有片段适龄与复核绑定。
                  </FieldDescription>
                </Field>
              </>
            ) : step === 0 ? (
              <BasicStep {...fields} />
            ) : step === 1 ? (
              <PermissionStep
                {...fields}
                discovery={false}
                issues={report?.issues.map((issue) => issue.path) ?? []}
              />
            ) : (
              <ReviewStep
                {...fields}
                dependencies={dependencies}
                onDependencies={(value) => {
                  setDependencies(value);
                  resetCheck();
                }}
              />
            )}
            {finalStep && (
              <div className="space-y-3 rounded-xl bg-app-background p-4">
                {usesWizard && (
                  <Field orientation="horizontal">
                    <input
                      id="knowledge-chunk-reviewed"
                      className="size-4 shrink-0 accent-primary"
                      type="checkbox"
                      checked={chunkReviewed}
                      onChange={(event) => {
                        setChunkReviewed(event.target.checked);
                        setReport(null);
                      }}
                    />
                    <FieldLabel htmlFor="knowledge-chunk-reviewed">
                      我已核对这份完整短卡，片段适龄与上述范围一致
                    </FieldLabel>
                  </Field>
                )}
                <Field orientation="horizontal">
                  <input
                    id="knowledge-reviewed"
                    type="checkbox"
                    className="size-4 shrink-0 accent-primary"
                    checked={confirmed}
                    onChange={(event) => {
                      setConfirmed(event.target.checked);
                      setReport(null);
                    }}
                  />
                  <FieldLabel htmlFor="knowledge-reviewed">
                    我已完成必要复核，以上用途依据及批准记录均如实填写
                  </FieldLabel>
                </Field>
              </div>
            )}
            {message && (
              <p role="status" className="text-sm text-success">
                {message}
              </p>
            )}
            {action.error && !confirmImport && (
              <div ref={feedback}>
                <FeedbackAlert type="error" title="操作未完成">
                  {action.error}
                </FeedbackAlert>
              </div>
            )}
          </div>
          <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 rounded-b-2xl border-t bg-card p-4 sm:gap-3 sm:px-7">
            {usesWizard && step > 0 && (
              <Button variant="outline" onClick={() => goToStep(step - 1)}>
                <ArrowLeft aria-hidden />
                上一步
              </Button>
            )}
            {!finalStep ? (
              <Button onClick={() => goToStep(step + 1)}>
                下一步
                <ArrowRight aria-hidden />
              </Button>
            ) : (
              <Button
                disabled={
                  action.pending || !confirmed || (usesWizard && !chunkReviewed)
                }
                onClick={() => void check()}
              >
                <ClipboardCheck aria-hidden />
                {action.pending
                  ? '正在处理…'
                  : editingDiscovery
                    ? '检查发布条件'
                    : '检查导入条件'}
              </Button>
            )}
          </div>
        </div>
        {report && finalStep && (
          <PreflightResult
            report={report}
            pending={action.pending}
            discovery={editingDiscovery}
            onEdit={usesWizard ? goToStep : undefined}
            onConfirm={() => setConfirmImport(true)}
          />
        )}
      </div>
      <ManifestPreview
        data={data}
        json={mode === 'json' ? json : null}
        discovery={editingDiscovery}
      />

      <Dialog open={confirmImport} onOpenChange={setConfirmImport}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingDiscovery ? '确认发布发现设置' : '确认导入并切换当前版本'}
            </DialogTitle>
            <DialogDescription>
              {editingDiscovery &&
              getValue(report?.manifest ?? {}, 'discovery.status') === 'allowed'
                ? '发布后，符合分类和月龄的登录用户可在「发现」浏览这条资料。'
                : editingDiscovery
                  ? '发布后，此版本不向登录用户共享展示。'
                  : null}
              本操作会切换当前版本，相关依赖与历史引用可能失效。问答使用新版本前需要建立索引。
            </DialogDescription>
          </DialogHeader>
          {action.error && (
            <FeedbackAlert type="error" title="操作未完成">
              {action.error}
            </FeedbackAlert>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmImport(false)}
              disabled={action.pending}
            >
              返回检查
            </Button>
            <Button
              disabled={action.pending || !report?.valid}
              onClick={() => {
                void action.perform(async () => {
                  const result = await adminApi.import(report!);
                  setConfirmImport(false);
                  setReport(null);
                  refreshAdmin();
                  if (editingDiscovery && !result.duplicate) {
                    navigate(
                      `/admin/knowledge/sources/${encodeURIComponent(result.sourceId)}`,
                    );
                    return true;
                  }
                  setMessage(
                    result.duplicate
                      ? '该版本已存在，未重新激活历史版本。'
                      : '导入成功。请到资料库显式建立索引。',
                  );
                  return true;
                });
              }}
            >
              {editingDiscovery ? '确认发布' : '确认导入'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </fieldset>
  );
}
