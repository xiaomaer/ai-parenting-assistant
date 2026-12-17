import {
  Field,
  FieldDescription,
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
import { ChevronDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { DiscoverySettings } from './discovery-settings';
import {
  basicFields,
  bodyFields,
  discoveryReviewFields,
  sourceFields,
  permissionGroups,
  reviewFields,
  getValue,
  type EditorField,
} from './form-model';
import { Status } from './ui';

export const steps = ['资料与正文', '用途依据', '复核与批准'];

export function StepProgress({ step }: { step: number }) {
  return (
    <ol
      aria-label="录入进度"
      className="flex items-center border-b bg-app-background/60 px-4 py-4 sm:px-8 sm:py-5"
    >
      {steps.map((name, i) => (
        <li
          key={name}
          aria-current={step === i ? 'step' : undefined}
          className={`flex items-center gap-1.5 text-xs whitespace-nowrap sm:gap-3 sm:text-sm ${i < 2 ? 'flex-1' : ''} ${i === step ? 'font-semibold text-primary-emphasis' : 'text-muted-foreground'}`}
        >
          <span
            className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold sm:size-7 ${i === step ? 'bg-primary text-primary-foreground' : i < step ? 'bg-secondary text-primary-emphasis' : 'border bg-card'}`}
          >
            {i + 1}
          </span>
          <span className="max-[380px]:sr-only">{name}</span>
          <span aria-hidden className="min-[380px]:hidden">
            {['资料', '用途', '复核'][i]}
          </span>
          {i < 2 && <span className="mr-1.5 h-px flex-1 bg-border sm:mx-3" />}
        </li>
      ))}
    </ol>
  );
}

const grid = 'grid min-w-0 gap-4 sm:grid-cols-2 sm:gap-x-5';
const section = 'min-w-0 border-t pt-6 first:border-t-0 first:pt-0';
type FieldsProps = {
  data: Record<string, unknown>;
  update: (path: string, value: unknown) => void;
  field: (spec: EditorField) => ReactNode;
};

export function BasicStep({ data, update, field }: FieldsProps) {
  return (
    <>
      <FieldSet className="min-w-0">
        <FieldLegend>基本信息</FieldLegend>
        <div className="grid min-w-0 grid-cols-2 gap-4 sm:gap-x-5">
          {basicFields.map(field)}
          <Field className="min-w-0 gap-2 max-sm:col-span-full">
            <FieldLabel htmlFor="knowledge-topics">主题</FieldLabel>
            <Input
              id="knowledge-topics"
              placeholder="多个主题用逗号分隔"
              defaultValue={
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
        </div>
      </FieldSet>
      <section className={section}>
        <FieldSet className="min-w-0">
          <FieldLegend>正文与限制</FieldLegend>
          <div className={grid}>{bodyFields.map(field)}</div>
        </FieldSet>
      </section>
      <section className={section}>
        <FieldSet className="min-w-0">
          <FieldLegend>来源信息</FieldLegend>
          <div className={grid}>{sourceFields.map(field)}</div>
        </FieldSet>
      </section>
    </>
  );
}

export function PermissionStep({
  data,
  update,
  field,
  discovery,
  issues,
}: { discovery: boolean; issues: string[] } & FieldsProps) {
  const [initialIssues] = useState(issues);
  return (
    <>
      <DiscoverySettings data={data} onChange={update} renderField={field} />
      {discovery ? (
        <section className={section}>
          <FieldSet className="min-w-0">
            <FieldLegend>版本与批准</FieldLegend>
            <div className={grid}>{discoveryReviewFields.map(field)}</div>
          </FieldSet>
        </section>
      ) : (
        <section className={section}>
          <h2 className="font-semibold">用途授权</h2>
          <p className="mt-1 mb-4 text-sm text-muted-foreground">
            逐项核对用途状态、依据和核查日期。展开可填写或修改。
          </p>
          <div className="divide-y rounded-xl border">
            {permissionGroups.map(({ path, label, fields }, index) => {
              const status = getValue(data, path + '.status');

              const matches = (issue: string) =>
                issue === path || issue.startsWith(path + '.');

              const invalid = issues.some(matches);
              return (
                <details
                  key={path}
                  open={index === 0 || initialIssues.some(matches)}
                  className="group"
                >
                  <summary className="flex cursor-pointer list-none items-center gap-3 p-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
                    <span className="flex-1">{label}</span>
                    {invalid ? (
                      <Status tone="error">需修正</Status>
                    ) : status === 'allowed' ? (
                      <Status tone="success">允许</Status>
                    ) : status === 'denied' ? (
                      <Status tone="error">禁止</Status>
                    ) : (
                      <Status tone="neutral">待核查</Status>
                    )}
                    <ChevronDown
                      className="size-4 text-muted-foreground group-open:rotate-180"
                      aria-hidden
                    />
                  </summary>
                  <div className={`${grid} px-4 pb-5`}>{fields.map(field)}</div>
                </details>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}

export function ReviewStep({
  data,
  field,
  update,
  dependencies,
  onDependencies,
}: {
  dependencies: string;
  onDependencies: (value: string) => void;
} & FieldsProps) {
  const [showDependencies] = useState(
    () => !!dependencies.trim() && dependencies.trim() !== '[]',
  );
  const professional = getValue(data, 'professionalReview.required') === 'true';
  return (
    <>
      <FieldSet className="min-w-0">
        <FieldLegend>内容与片段复核</FieldLegend>
        <div className={grid}>
          {reviewFields
            .filter(
              (f) =>
                f.path.startsWith('contentReview.') ||
                f.path.startsWith('retrievalPolicy.'),
            )
            .map(field)}
          <Field className="min-w-0 gap-2">
            <FieldLabel htmlFor="professional-required">
              是否需要专业复核
            </FieldLabel>
            <NativeSelect
              id="professional-required"
              value={professional ? 'yes' : 'no'}
              onChange={(event) => {
                const required = event.target.value === 'yes';
                update('professionalReview', {
                  required,
                  reason: getValue(data, 'professionalReview.reason'),
                  ...(required ? { reviewer: '', reviewedAt: '' } : {}),
                });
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
          {reviewFields
            .filter((f) => f.path === 'professionalReview.reason')
            .map(field)}
          {professional && (
            <>
              {field({
                path: 'professionalReview.reviewer',
                label: '专业复核人',
              })}
              {field({
                path: 'professionalReview.reviewedAt',
                label: '专业复核日期',
                type: 'date',
              })}
            </>
          )}
        </div>
      </FieldSet>
      <section className={section}>
        <FieldSet className="min-w-0">
          <FieldLegend>批准与保留</FieldLegend>
          <div className={grid}>
            {reviewFields
              .filter(
                (f) =>
                  f.path.startsWith('approval.') ||
                  f.path === 'permissions.retention',
              )
              .map(field)}
          </div>
        </FieldSet>
      </section>
      <details className="rounded-xl border p-4" open={showDependencies}>
        <summary className="cursor-pointer text-sm font-medium">
          依赖来源（选填）
        </summary>
        <Field className="mt-4 gap-2">
          <FieldLabel htmlFor="knowledge-dependencies">
            依赖来源 JSON 数组
          </FieldLabel>
          <Textarea
            id="knowledge-dependencies"
            rows={3}
            value={dependencies}
            onChange={(event) => onDependencies(event.target.value)}
          />
          <FieldDescription>
            每项需填写 sourceId、version 和
            hash，可从资料详情复制。修改支撑版本后需重新复核。
          </FieldDescription>
        </Field>
      </details>
    </>
  );
}
