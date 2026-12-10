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
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { useMutation } from '@/features/children/use-page-data';
import type { KnowledgePreflight } from '@parenting/contracts';
import { useState } from 'react';
import { ManifestField } from './manifest-field';
import { adminApi, refreshAdmin } from './api';
import {
  basicFields,
  emptyManifest,
  getValue,
  parseKnowledgeFile,
  permissionGroups,
  reviewFields,
  setValue,
  type EditorField,
} from './form-model';
import { AdminNotice } from './ui';

export function ManifestEditor({
  initial,
}: {
  initial?: Record<string, unknown> | undefined;
}) {
  const [data, setData] = useState(initial ?? emptyManifest);
  const [mode, setMode] = useState<'form' | 'json'>('form');
  const [json, setJson] = useState('');
  const [step, setStep] = useState(0);
  const [report, setReport] = useState<KnowledgePreflight | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [professional, setProfessional] = useState(
    getValue(data, 'professionalReview.required') === 'true',
  );
  const [chunkReviewed, setChunkReviewed] = useState(false);
  const [message, setMessage] = useState('');
  const [confirmImport, setConfirmImport] = useState(false);
  const action = useMutation();

  function update(path: string, value: unknown) {
    setData((current) => setValue(current, path, value));
    setReport(null);
    setConfirmed(false);
    if (
      path === 'originalText' ||
      path === 'chineseText' ||
      path.startsWith('age.')
    )
      setChunkReviewed(false);
    setMessage('');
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

  async function readFile(file: File | undefined) {
    if (!file) return;
    await action.perform(async () => {
      if (file.size > 512000) throw new Error('文件不能超过 500 KB');
      const value = parseKnowledgeFile(await file.text(), file.size);
      setData(value);
      setProfessional(
        getValue(value, 'professionalReview.required') === 'true',
      );
      setChunkReviewed(false);
      setJson(JSON.stringify(value, null, 2));
      setMode('json');
      setReport(null);
      setConfirmed(false);
      setMessage('已在页面内存读取，尚未上传或导入。');
      return true;
    });
  }

  async function check() {
    await action.perform(async () => {
      if (!confirmed)
        throw new Error('请先确认已完成实际复核，并如实填写批准记录');
      const input =
        mode === 'json'
          ? parseKnowledgeFile(json, new TextEncoder().encode(json).length)
          : data;
      if (mode === 'form' && !chunkReviewed)
        throw new Error('请明确复核展示正文和片段适龄');
      const result = await adminApi.preflight(
        input,
        mode === 'form'
          ? [
              {
                minMonths: Number(getValue(input, 'age.minMonths')),
                maxMonths: Number(getValue(input, 'age.maxMonths')),
              },
            ]
          : undefined,
      );
      setReport(result);
      setMessage('');
      return true;
    });
  }

  return (
    <fieldset disabled={action.pending} className="flex min-w-0 flex-col gap-6">
      <AdminNotice title="轻量后台：导入会立即切换当前版本">
        索引完成前可能暂不可问答，相关历史依据可能失效。表单仅保留在当前页面；预检不调用模型，建立索引会使用现有额度。
      </AdminNotice>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="knowledge-file">导入已有 JSON</FieldLabel>
          <Input
            id="knowledge-file"
            type="file"
            accept=".json,application/json"
            disabled={action.pending}
            onChange={(event) => void readFile(event.target.files?.[0])}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="editor-mode">录入方式</FieldLabel>
          <NativeSelect
            id="editor-mode"
            value={mode}
            disabled={action.pending}
            onChange={(event) => {
              const nextMode = event.target.value as 'form' | 'json';
              void action.perform(async () => {
                if (nextMode === 'form') {
                  const parsed = parseKnowledgeFile(
                    json,
                    new TextEncoder().encode(json).length,
                  );
                  setData(parsed);
                  setProfessional(
                    getValue(parsed, 'professionalReview.required') === 'true',
                  );
                } else setJson(JSON.stringify(data, null, 2));
                setMode(nextMode);
                setStep(0);
                setReport(null);
                setConfirmed(false);
                setChunkReviewed(false);
                return true;
              });
            }}
          >
            <NativeSelectOption value="form">
              表单录入完整短卡
            </NativeSelectOption>
            <NativeSelectOption value="json">
              编辑完整 JSON 清单
            </NativeSelectOption>
          </NativeSelect>
        </Field>
      </FieldGroup>
      {mode === 'json' ? (
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="knowledge-json">完整资料清单</FieldLabel>
            <div className="max-h-96 overflow-y-auto rounded-md">
              <Textarea
                id="knowledge-json"
                value={json}
                rows={20}
                disabled={action.pending}
                onChange={(event) => {
                  setJson(event.target.value);
                  setReport(null);
                  setConfirmed(false);
                }}
              />
            </div>
            <FieldDescription>
              保留既有片段适龄与复核绑定；不自动改写批准记录。
            </FieldDescription>
          </Field>
        </FieldGroup>
      ) : (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            步骤 {step + 1} / 3：
            {['资料与正文', '用途依据', '复核与批准'][step]}
          </p>
          <div hidden={step !== 0}>
            <FieldSet>
              <FieldLegend>资料、正文与适龄</FieldLegend>
              <FieldGroup className="sm:grid sm:grid-cols-2">
                {basicFields.map(field)}
                <Field>
                  <FieldLabel htmlFor="knowledge-topics">
                    主题（以逗号分隔）
                  </FieldLabel>
                  <Input
                    id="knowledge-topics"
                    value={
                      Array.isArray(data.topics) ? data.topics.join('，') : ''
                    }
                    onChange={(event) =>
                      update(
                        'topics',
                        event.target.value
                          .split(/[,，]/)
                          .map((text) => text.trim())
                          .filter(Boolean),
                      )
                    }
                  />
                </Field>
              </FieldGroup>
            </FieldSet>
          </div>
          <div hidden={step !== 1}>
            <div className="flex flex-col gap-6">
              {permissionGroups.map((group) => (
                <FieldSet key={group.label}>
                  <FieldLegend>{group.label}</FieldLegend>
                  <FieldGroup className="sm:grid sm:grid-cols-2">
                    {group.fields.map(field)}
                  </FieldGroup>
                </FieldSet>
              ))}
            </div>
          </div>
          <div hidden={step !== 2}>
            <div className="flex flex-col gap-6">
              <FieldSet>
                <FieldLegend>复核与批准</FieldLegend>
                <FieldGroup className="sm:grid sm:grid-cols-2">
                  {reviewFields.map(field)}
                  <Field>
                    <FieldLabel htmlFor="professional-required">
                      是否需要专业复核
                    </FieldLabel>
                    <NativeSelect
                      id="professional-required"
                      value={professional ? 'yes' : 'no'}
                      onChange={(event) => {
                        const required = event.target.value === 'yes';
                        setProfessional(required);
                        update(
                          'professionalReview',
                          required
                            ? {
                                required: true,
                                reason: getValue(
                                  data,
                                  'professionalReview.reason',
                                ),
                                reviewer: '',
                                reviewedAt: '',
                              }
                            : {
                                required: false,
                                reason: getValue(
                                  data,
                                  'professionalReview.reason',
                                ),
                              },
                        );
                      }}
                    >
                      <NativeSelectOption value="no">
                        不需要，填写实际原因
                      </NativeSelectOption>
                      <NativeSelectOption value="yes">
                        需要，填写复核人和日期
                      </NativeSelectOption>
                    </NativeSelect>
                  </Field>
                  {professional
                    ? [
                        field({
                          path: 'professionalReview.reviewer',
                          label: '专业复核人',
                        }),
                        field({
                          path: 'professionalReview.reviewedAt',
                          label: '专业复核日期',
                          type: 'date',
                        }),
                      ]
                    : null}
                </FieldGroup>
              </FieldSet>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="knowledge-dependencies">
                    依赖来源（JSON 数组，可留空）
                  </FieldLabel>
                  <Textarea
                    id="knowledge-dependencies"
                    rows={3}
                    defaultValue={JSON.stringify(data.dependencies ?? [])}
                    onBlur={(event) => {
                      void action.perform(async () => {
                        const value: unknown = JSON.parse(
                          event.target.value || '[]',
                        );
                        if (!Array.isArray(value))
                          throw new Error('依赖必须是 JSON 数组');
                        update('dependencies', value);
                        return true;
                      });
                    }}
                  />
                  <FieldDescription>
                    选择的每项须填写 sourceId、version 和
                    hash；可从资料详情复制。修改支撑版本后需重新复核。
                  </FieldDescription>
                </Field>
              </FieldGroup>
              <FieldGroup>
                <Field orientation="horizontal">
                  <input
                    id="knowledge-chunk-reviewed"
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
              </FieldGroup>
            </div>
          </div>
        </>
      )}
      <div hidden={mode === 'form' && step !== 2}>
        <FieldGroup>
          <Field orientation="horizontal">
            <input
              id="knowledge-reviewed"
              type="checkbox"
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
        </FieldGroup>
      </div>
      {action.error ? (
        <FeedbackAlert type="error" title="操作未完成">
          {action.error}
        </FeedbackAlert>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {mode === 'form' && step > 0 ? (
          <Button
            variant="outline"
            disabled={action.pending}
            onClick={() => setStep((value) => value - 1)}
          >
            上一步
          </Button>
        ) : null}
        {mode === 'form' && step < 2 ? (
          <Button
            disabled={action.pending}
            onClick={() => setStep((value) => value + 1)}
          >
            下一步
          </Button>
        ) : (
          <Button
            disabled={action.pending || !confirmed}
            onClick={() => void check()}
          >
            {action.pending ? '正在处理…' : '检查导入条件'}
          </Button>
        )}
      </div>
      {report ? (
        <section aria-live="polite" className="flex flex-col gap-4">
          <h2 className="text-lg font-medium">检查结果</h2>
          {report.issues.length ? (
            <FeedbackAlert type="error" title="请修正以下字段">
              <ul className="list-inside list-disc">
                {report.issues.map((issue, index) => (
                  <li key={index}>
                    {issue.path}：{issue.message}
                  </li>
                ))}
              </ul>
            </FeedbackAlert>
          ) : null}
          {report.warnings.length ? (
            <AdminNotice title="可用性与版本影响">
              <ul className="list-inside list-disc">
                {report.warnings.map((text, index) => (
                  <li key={index}>{text}</li>
                ))}
              </ul>
            </AdminNotice>
          ) : null}
          <p>
            变更字段：{report.changes.join('、') || '无变化'}；预期状态版本：
            {report.expectedRevision}
          </p>
          {report.chunks.map((chunk) => (
            <div key={chunk.ordinal} className="flex flex-col gap-2">
              <h3>
                片段 {chunk.ordinal + 1} · {Array.from(chunk.text).length} 码点
              </h3>
              <p className="whitespace-pre-wrap break-words">{chunk.text}</p>
            </div>
          ))}
          {report.valid ? (
            <div>
              <Button
                disabled={action.pending}
                onClick={() => setConfirmImport(true)}
              >
                导入并切换当前版本
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <Dialog open={confirmImport} onOpenChange={setConfirmImport}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认导入并切换当前版本</DialogTitle>
            <DialogDescription>
              本操作不会自动建立索引。新版本切换后，旧版将不再作为当前依据；索引完成前可能暂不可用。
            </DialogDescription>
          </DialogHeader>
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
                  setMessage(
                    result.duplicate
                      ? '该版本已存在，未重新激活历史版本。'
                      : '导入成功。请到资料库显式建立索引。',
                  );
                  refreshAdmin();
                  return true;
                });
              }}
            >
              确认导入
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </fieldset>
  );
}
