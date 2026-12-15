import { useId, useRef, useState, type FormEvent } from 'react';
import { BookmarkPlus, Pencil } from 'lucide-react';
import {
  getChatInputError,
  normalizeChatInput,
  type Memory,
  type MemorySource,
} from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useMutation } from '@/features/children/use-page-data';
import { MutationError } from '@/features/navigation/page';
import { ContextRequestError, createOperation } from '@/lib/context-api';
import { memoriesApi, memoriesChanged } from './api';

type EditorProps = {
  text: string;
  childName: string;
  disabled?: boolean;
} & (
  { source: MemorySource; memory?: never } | { memory: Memory; source?: never }
);

export function MemoryEditor(props: EditorProps) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const mutation = useMutation();
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (mutation.pending) return;
        if (value) mutation.clearError();
        setOpen(value);
      }}
    >
      {props.memory ? (
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="pointer-coarse:min-h-11"
            disabled={props.disabled}
          >
            <Pencil aria-hidden="true" />
            纠正
          </Button>
        </DialogTrigger>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={props.disabled}
                aria-label="保存为记忆"
              >
                <BookmarkPlus aria-hidden="true" />
              </Button>
            </DialogTrigger>
          </TooltipTrigger>
          <TooltipContent>保存为记忆</TooltipContent>
        </Tooltip>
      )}
      <span role="status" className="sr-only">
        {saved ? '已保存记忆' : ''}
      </span>
      {open ? (
        <MemoryForm
          {...props}
          mutation={mutation}
          onCancel={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            setSaved(true);
            window.dispatchEvent(new Event(memoriesChanged));
          }}
        />
      ) : null}
    </Dialog>
  );
}

function MemoryForm({
  text: initialText,
  childName,
  memory,
  source,
  mutation,
  onCancel,
  onSaved,
}: EditorProps & {
  mutation: ReturnType<typeof useMutation>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [text, setText] = useState(initialText);
  const [error, setError] = useState('');
  const [latest, setLatest] = useState(memory);
  const [conflict, setConflict] = useState(false);
  const operation = useRef(createOperation());
  const id = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (conflict) return;
    const error = getChatInputError(text);
    setError(error);
    if (error) return;
    const normalized = normalizeChatInput(text);
    const result = await mutation.perform(async () => {
      if (source) {
        const payload = { source, text: normalized };
        return memoriesApi.create({
          ...payload,
          operationId: operation.current(payload),
        });
      }
      if (!latest) return null;
      const payload = { text: normalized, expectedVersion: latest.version };
      try {
        return await memoriesApi.update(latest.id, {
          ...payload,
          operationId: operation.current(payload),
        });
      } catch (error) {
        if (error instanceof ContextRequestError && error.status === 409)
          setConflict(true);
        throw error;
      }
    });
    if (result) onSaved();
  }

  async function refresh() {
    if (!latest) return;
    const current = await mutation.perform(() => memoriesApi.get(latest.id));
    if (current) {
      setLatest(current);
      setConflict(false);
    }
  }

  return (
    <DialogContent
      className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col"
      onEscapeKeyDown={(event) => {
        if (mutation.pending) event.preventDefault();
      }}
      onInteractOutside={(event) => {
        if (mutation.pending) event.preventDefault();
      }}
    >
      <DialogHeader>
        <DialogTitle>{memory ? '纠正记忆' : '保存为长期记忆'}</DialogTitle>
        <DialogDescription className="break-words">
          为「{childName}」记录稳定偏好或长期约束。每次都需手动选用。
        </DialogDescription>
      </DialogHeader>
      <form
        className="flex min-h-0 flex-col gap-4"
        onSubmit={(event) => void submit(event)}
      >
        <div className="min-h-0 space-y-3 overflow-y-auto p-1">
          <Field>
            <FieldLabel htmlFor={id}>记忆正文</FieldLabel>
            <Textarea
              id={id}
              value={text}
              rows={4}
              maxLength={1000}
              disabled={mutation.pending}
              aria-invalid={!!error}
              onChange={(event) => {
                setText(event.target.value);
                setError('');
              }}
              className="field-sizing-fixed"
            />
          </Field>
          <MutationError message={error || mutation.error} />
          {conflict ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={mutation.pending}
              onClick={() => void refresh()}
            >
              查看最新版本并保留草稿
            </Button>
          ) : null}
          {latest && memory && latest.version !== memory.version ? (
            <div className="rounded-md border px-3 py-2 text-sm">
              <p className="font-medium">当前已保存版本</p>
              <p className="break-words whitespace-pre-wrap">{latest.text}</p>
            </div>
          ) : null}
        </div>
        <DialogFooter className="shrink-0 flex-row justify-end">
          <Button
            type="button"
            variant="outline"
            disabled={mutation.pending}
            onClick={onCancel}
          >
            取消
          </Button>
          <Button
            type="submit"
            disabled={mutation.pending || conflict || !text.trim()}
          >
            {mutation.pending ? '正在处理…' : '确认保存'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
