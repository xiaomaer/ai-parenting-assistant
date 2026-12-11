import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { BookmarkPlus } from 'lucide-react';
import {
  getActionFieldsError,
  type ActionDraft,
  type ActionFields as Fields,
} from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { MutationError, RequestState } from '@/features/navigation/page';
import { useMutation, usePageData } from '@/features/children/use-page-data';
import { createOperation } from '@/lib/context-api';
import { ActionFields } from './action-fields';
import { actionsApi, actionsChanged } from './api';

function SaveEditor({
  draft,
  mutation,
  onSaved,
  onCancel,
}: {
  draft: ActionDraft;
  mutation: ReturnType<typeof useMutation>;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState<Fields>({
    title: draft.title,
    steps: draft.steps,
    conditions: draft.conditions,
  });
  const [error, setError] = useState('');
  const operation = useRef(createOperation());
  return (
    <form
      className="flex min-h-0 min-w-0 flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        const error = getActionFieldsError(value);
        setError(error);
        if (error) return;
        const input = { ...value, source: draft.source };
        void mutation
          .perform(() =>
            actionsApi.create({
              ...input,
              operationId: operation.current(input),
            }),
          )
          .then((card) => {
            if (card) {
              actionsChanged();
              onSaved(card.id);
            }
          });
      }}
    >
      <div className="flex min-h-0 flex-col gap-6 overflow-y-auto">
        <p className="text-sm text-muted-foreground">
          {draft.subjectName} ·{' '}
          {draft.knowledgeUsed
            ? '来源回答参考了资料；编辑后的步骤需自行确认。'
            : '来源回答未使用知识依据。'}
        </p>
        <ActionFields
          value={value}
          onChange={setValue}
          disabled={mutation.pending}
        />
        <MutationError message={error || mutation.error} />
      </div>
      <DialogFooter className="shrink-0 flex-row justify-end border-t pt-4">
        <Button
          type="button"
          variant="outline"
          disabled={mutation.pending}
          onClick={onCancel}
        >
          取消
        </Button>
        <Button type="submit" disabled={mutation.pending}>
          {mutation.pending ? '正在保存…' : '确认保存'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function SaveActionButton({
  runId,
  disabled,
}: {
  runId: string;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState('');
  const mutation = useMutation();
  const page = usePageData<ActionDraft>(
    open ? `/runs/${runId}/action-draft` : null,
  );
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!mutation.pending) setOpen(value);
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label="保存行动"
              >
                <BookmarkPlus aria-hidden="true" />
              </Button>
            </DialogTrigger>
          </TooltipTrigger>
          <TooltipContent>保存行动</TooltipContent>
        </Tooltip>
        <DialogContent
          className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-2xl"
          showCloseButton={!mutation.pending}
          onEscapeKeyDown={(event) => {
            if (mutation.pending) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (mutation.pending) event.preventDefault();
          }}
        >
          <DialogHeader className="shrink-0 text-left">
            <DialogTitle>保存行动</DialogTitle>
            <DialogDescription>
              从完整回答预填。检查并修改后再保存；保存不代表专业审核通过。
            </DialogDescription>
          </DialogHeader>
          <RequestState
            loading={page.loading}
            error={page.error}
            status={page.status}
            retry={page.reload}
          />
          {!page.loading && !page.error && page.data ? (
            <SaveEditor
              draft={page.data}
              mutation={mutation}
              onCancel={() => setOpen(false)}
              onSaved={(id) => {
                setSaved(id);
                setOpen(false);
              }}
            />
          ) : null}
          {page.loading || page.error || !page.data ? (
            <DialogFooter className="shrink-0 flex-row justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                取消
              </Button>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>
      {saved ? (
        <Link
          className="text-sm text-primary underline underline-offset-4"
          to={`/actions/${saved}`}
        >
          查看已保存行动
        </Link>
      ) : null}
    </>
  );
}
