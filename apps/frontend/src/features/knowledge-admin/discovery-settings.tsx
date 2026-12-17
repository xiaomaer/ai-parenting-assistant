import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { categories } from '@parenting/contracts';
import { useId, type ReactNode } from 'react';
import {
  discoveryCategories,
  discoveryEvidenceFields,
  getValue,
  type EditorField,
} from './form-model';

export function DiscoverySettings({
  data,
  onChange,
  renderField,
}: {
  data: Record<string, unknown>;
  onChange: (path: string, value: unknown) => void;
  renderField: (field: EditorField) => ReactNode;
}) {
  const id = useId();
  const status = getValue(data, 'discovery.status');
  const selected = discoveryCategories(data);
  const body =
    typeof data.chineseText === 'string'
      ? data.chineseText
      : getValue(data, 'originalText');
  const tooLong = status === 'allowed' && Array.from(body).length > 800;
  return (
    <FieldSet>
      <FieldLegend>用于发现</FieldLegend>
      <FieldGroup>
        <Field data-invalid={tooLong}>
          <FieldLabel htmlFor={id}>发现展示状态</FieldLabel>
          <NativeSelect
            id={id}
            value={status}
            aria-invalid={tooLong}
            aria-describedby={
              tooLong ? `${id}-scope ${id}-length` : `${id}-scope`
            }
            onChange={(event) => {
              const value = event.target.value;
              if (value) onChange('discovery.status', value);
              else onChange('discovery', undefined);
            }}
          >
            <NativeSelectOption value="">未设置</NativeSelectOption>
            <NativeSelectOption value="unknown">待核查</NativeSelectOption>
            <NativeSelectOption value="allowed">
              已获准用于发现
            </NativeSelectOption>
            <NativeSelectOption value="denied">不允许展示</NativeSelectOption>
          </NativeSelect>
          <FieldDescription id={`${id}-scope`}>
            获准发布后，符合分类和适用月龄的登录用户可在「发现」浏览。
          </FieldDescription>
          {tooLong ? (
            <FieldError id={`${id}-length`}>
              用于发现的正文须在 800 字符以内。
            </FieldError>
          ) : null}
        </Field>
        {status ? (
          <>
            <FieldSet className="gap-3">
              <FieldLegend variant="label">发现分类（至少选一项）</FieldLegend>
              <FieldGroup className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {categories.map(({ id: category, label }) => (
                  <Field key={category} orientation="horizontal">
                    <input
                      id={`${id}-${category}`}
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={selected.includes(category)}
                      onChange={(event) =>
                        onChange(
                          'discovery.categories',
                          event.target.checked
                            ? [...selected, category]
                            : selected.filter((value) => value !== category),
                        )
                      }
                    />
                    <FieldLabel htmlFor={`${id}-${category}`}>
                      {label}
                    </FieldLabel>
                  </Field>
                ))}
              </FieldGroup>
            </FieldSet>
            <FieldGroup className="sm:grid sm:grid-cols-2">
              {discoveryEvidenceFields.map(renderField)}
            </FieldGroup>
          </>
        ) : null}
      </FieldGroup>
    </FieldSet>
  );
}
