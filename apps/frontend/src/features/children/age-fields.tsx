import { useId } from 'react';
import { todayInShanghai, type Age } from '@parenting/contracts';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';

export type AgeDraft = {
  mode: 'unknown' | 'birthDate' | 'manual';
  birthDate: string;
  months: string;
};
export const emptyAge: AgeDraft = {
  mode: 'unknown',
  birthDate: '',
  months: '',
};

export function ageDraft(age: Age | null): AgeDraft {
  return age?.kind === 'birthDate'
    ? { mode: age.kind, birthDate: age.birthDate, months: '' }
    : age?.kind === 'manual'
      ? { mode: age.kind, birthDate: '', months: String(age.months) }
      : emptyAge;
}

export function readAge(draft: AgeDraft): Age | null {
  if (draft.mode === 'unknown') return null;
  return draft.mode === 'birthDate'
    ? { kind: 'birthDate', birthDate: draft.birthDate }
    : {
        kind: 'manual',
        months: draft.months.trim() ? Number(draft.months) : NaN,
        observedOn: todayInShanghai(),
      };
}

export function AgeFields({
  value,
  onChange,
  allowUnknown = false,
  disabled = false,
}: {
  value: AgeDraft;
  onChange: (draft: AgeDraft) => void;
  allowUnknown?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <>
      <Field data-disabled={disabled}>
        <FieldLabel htmlFor={`${id}-mode`}>年龄依据</FieldLabel>
        <NativeSelect
          id={`${id}-mode`}
          value={value.mode}
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...value, mode: event.target.value as AgeDraft['mode'] })
          }
        >
          {allowUnknown ? (
            <NativeSelectOption value="unknown">暂不提供</NativeSelectOption>
          ) : null}
          <NativeSelectOption value="birthDate">出生日期</NativeSelectOption>
          <NativeSelectOption value="manual">手动填写月龄</NativeSelectOption>
        </NativeSelect>
      </Field>
      {value.mode === 'birthDate' ? (
        <Field data-disabled={disabled}>
          <FieldLabel htmlFor={`${id}-birth`}>出生日期</FieldLabel>
          <Input
            id={`${id}-birth`}
            type="date"
            max={todayInShanghai()}
            value={value.birthDate}
            required
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...value, birthDate: event.target.value })
            }
          />
          <FieldDescription>
            用于自动计算当前年龄，不必同时提供手动月龄。
          </FieldDescription>
        </Field>
      ) : value.mode === 'manual' ? (
        <Field data-disabled={disabled}>
          <FieldLabel htmlFor={`${id}-months`}>月龄（0–83 个月）</FieldLabel>
          <Input
            id={`${id}-months`}
            type="number"
            inputMode="numeric"
            min={0}
            max={83}
            step={1}
            value={value.months}
            required
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...value, months: event.target.value })
            }
          />
          <FieldDescription>
            例如 2 岁 3 个月填
            27。保存时记录今天的确认日期，跨日使用需再次确认。
          </FieldDescription>
        </Field>
      ) : (
        <FieldDescription>
          可以先记录问题，后续再补充影响回答的年龄信息。
        </FieldDescription>
      )}
    </>
  );
}
