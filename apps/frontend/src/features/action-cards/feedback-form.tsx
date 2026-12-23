import { useActionVersion, VersionRecovery } from './version-recovery';
import { useId, useRef, useState } from 'react';
import {
  attemptLabels,
  helpfulnessLabels,
  type ActionCard,
} from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
} from '@/components/ui/field';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { MutationError } from '@/features/navigation/page';
import { useMutation } from '@/features/children/use-page-data';
import { createOperation } from '@/lib/context-api';
import { actionsApi, actionsChanged } from './api';

export function FeedbackForm({
  card,
  saved,
  onSavedVersionChange,
}: {
  card: ActionCard;
  saved: boolean;
  onSavedVersionChange: (version: number | null) => void;
}) {
  const id = useId();
  const [feedback, setFeedback] = useState(card.feedback);
  const mutation = useMutation();
  const recovery = useActionVersion(card.version);
  const operation = useRef(createOperation());
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        const input = { ...feedback, expectedVersion: recovery.version };
        void mutation
          .perform(() =>
            actionsApi.feedback(card.id, {
              ...input,
              operationId: operation.current(input),
            }),
          )
          .then((value) => {
            if (value) {
              actionsChanged();
              onSavedVersionChange(value.version);
            }
          });
      }}
    >
      <FieldGroup>
        <div className="grid min-w-0 gap-6 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`${id}-attempt`}>是否尝试</FieldLabel>
            <NativeSelect
              id={`${id}-attempt`}
              disabled={mutation.pending}
              value={feedback.attempt ?? ''}
              onChange={(event) => {
                onSavedVersionChange(null);
                setFeedback({
                  ...feedback,
                  attempt: (event.target.value ||
                    null) as typeof feedback.attempt,
                });
              }}
            >
              <NativeSelectOption value="">未填写</NativeSelectOption>
              {Object.entries(attemptLabels).map(([value, label]) => (
                <NativeSelectOption key={value} value={value}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-help`}>是否有帮助</FieldLabel>
            <NativeSelect
              id={`${id}-help`}
              disabled={mutation.pending}
              value={feedback.helpfulness ?? ''}
              onChange={(event) => {
                onSavedVersionChange(null);
                setFeedback({
                  ...feedback,
                  helpfulness: (event.target.value ||
                    null) as typeof feedback.helpfulness,
                });
              }}
            >
              <NativeSelectOption value="">未填写（未知）</NativeSelectOption>
              {Object.entries(helpfulnessLabels).map(([value, label]) => (
                <NativeSelectOption key={value} value={value}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor={`${id}-reason`}>原因或限制（选填）</FieldLabel>
          <Textarea
            className="max-h-50 overflow-y-auto"
            id={`${id}-reason`}
            disabled={mutation.pending}
            rows={3}
            maxLength={1000}
            value={feedback.reason}
            onChange={(event) => {
              onSavedVersionChange(null);
              setFeedback({ ...feedback, reason: event.target.value });
            }}
          />
          <FieldDescription>
            已尝试不等于有帮助；没有反馈时保持未知。
          </FieldDescription>
        </Field>
      </FieldGroup>
      <MutationError message={mutation.error} />
      {mutation.error ? (
        <VersionRecovery id={card.id} state={recovery} />
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-4">
        {saved ? (
          <span role="status" className="mr-auto text-sm text-muted-foreground">
            反馈已保存
          </span>
        ) : null}
        <Button disabled={mutation.pending} type="submit">
          {mutation.pending ? '正在保存…' : '保存反馈'}
        </Button>
      </div>
    </form>
  );
}
