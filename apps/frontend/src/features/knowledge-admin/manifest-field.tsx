import type { ChangeEvent } from 'react';
import type { KnowledgeIssue } from '@parenting/contracts';
import { Field, FieldLabel, FieldDescription } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { getValue, type EditorField } from './form-model';

export function ManifestField({
  spec,
  data,
  issues,
  pending,
  onChange,
}: {
  spec: EditorField;
  data: Record<string, unknown>;
  issues: KnowledgeIssue[];
  pending: boolean;
  onChange: (path: string, value: unknown) => void;
}) {
  const id = `knowledge-${spec.path}`;
  const issue =
    issues.filter(
      (item) =>
        item.path === spec.path || item.path.startsWith(spec.path + '.'),
    ) ?? [];
  const value = getValue(data, spec.path);
  const common = {
    id,
    value,
    'aria-invalid': !!issue.length,
    'aria-describedby': issue.length ? `${id}-error` : undefined,
    disabled: pending,
    onChange: (
      event: ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) =>
      onChange(
        spec.path,
        spec.type === 'number'
          ? event.target.value === ''
            ? ''
            : Number(event.target.value)
          : spec.path === 'chineseText' && event.target.value === ''
            ? null
            : event.target.value,
      ),
  };
  return (
    <Field
      key={spec.path}
      data-invalid={!!issue.length}
      className={spec.type === 'textarea' ? 'sm:col-span-2' : undefined}
    >
      <FieldLabel htmlFor={id}>{spec.label}</FieldLabel>
      {spec.type === 'textarea' ? (
        <Textarea {...common} rows={4} />
      ) : spec.type === 'status' ? (
        <NativeSelect {...common}>
          <NativeSelectOption value="unknown">未知，待核查</NativeSelectOption>
          <NativeSelectOption value="allowed">
            允许，有具体依据
          </NativeSelectOption>
          <NativeSelectOption value="denied">禁止</NativeSelectOption>
        </NativeSelect>
      ) : spec.type === 'retention' ? (
        <NativeSelect {...common}>
          <NativeSelectOption value="retain-history">
            保留获准历史正文
          </NativeSelectOption>
          <NativeSelectOption value="purge-on-withdrawal">
            撤下时清除正文
          </NativeSelectOption>
        </NativeSelect>
      ) : (
        <Input
          {...common}
          type={spec.type ?? 'text'}
          min={spec.type === 'number' ? 0 : undefined}
          max={spec.type === 'number' ? 72 : undefined}
        />
      )}
      {issue.length ? (
        <FieldDescription id={`${id}-error`}>
          {issue.map((item) => item.message).join('；')}
        </FieldDescription>
      ) : null}
    </Field>
  );
}
