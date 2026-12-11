import { useId } from 'react';
import type { ActionFields as Fields } from '@parenting/contracts';
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

export function ActionFields({
  value,
  onChange,
  disabled = false,
}: {
  value: Fields;
  onChange: (value: Fields) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <FieldGroup>
      <Field data-disabled={disabled}>
        <FieldLabel htmlFor={`${id}-title`}>行动标题</FieldLabel>
        <Input
          id={`${id}-title`}
          value={value.title}
          maxLength={120}
          required
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...value, title: event.target.value })
          }
        />
      </Field>
      <Field data-disabled={disabled}>
        <FieldLabel htmlFor={`${id}-steps`}>具体步骤</FieldLabel>
        <Textarea
          className="field-sizing-fixed h-40 max-h-50 resize-y overflow-y-auto"
          id={`${id}-steps`}
          value={value.steps}
          maxLength={10000}
          rows={6}
          required
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...value, steps: event.target.value })
          }
        />
        <FieldDescription>
          保留你想尝试的部分，可以按实际条件修改。
        </FieldDescription>
      </Field>
      <Field data-disabled={disabled}>
        <FieldLabel htmlFor={`${id}-conditions`}>适用条件（选填）</FieldLabel>
        <Textarea
          className="max-h-30 overflow-y-auto"
          id={`${id}-conditions`}
          value={value.conditions}
          maxLength={2000}
          rows={2}
          disabled={disabled}
          placeholder="例如：成人陪同、材料和停止条件"
          onChange={(event) =>
            onChange({ ...value, conditions: event.target.value })
          }
        />
      </Field>
    </FieldGroup>
  );
}
