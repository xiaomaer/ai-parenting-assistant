import { useRef, useState, type FormEvent } from 'react';
import { describeAge, getAgeError, type Child } from '@parenting/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { contextApi, createOperation } from '@/lib/context-api';
import { AgeFields, ageDraft, readAge } from './age-fields';

export function ChildEditor({
  child,
  pending,
  onSave,
  onCancel,
  perform,
}: {
  child: Child | null;
  pending: boolean;
  onSave: (child: Child) => void;
  onCancel: () => void;
  perform: <T>(action: () => Promise<T>) => Promise<T | null>;
}) {
  const [name, setName] = useState(child?.displayName ?? '');
  const [age, setAge] = useState(() =>
    child?.age
      ? ageDraft(child.age)
      : { mode: 'birthDate' as const, birthDate: '', months: '' },
  );
  const [error, setError] = useState('');
  const [current, setCurrent] = useState(child);
  const operation = useRef(createOperation());

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = readAge(age);
    const message = !name.trim()
      ? '请填写昵称'
      : !parsed
        ? '请选择年龄依据'
        : getAgeError(parsed);
    setError(message);
    if (message || !parsed) return;
    const body = { displayName: name.trim(), age: parsed };
    const saved = await perform(() =>
      current
        ? contextApi.updateChild(current.id, {
            ...body,
            expectedVersion: current.version,
          })
        : contextApi.createChild({
            ...body,
            operationId: operation.current(body),
          }),
    );
    if (saved) onSave(saved);
  }

  async function reload() {
    if (!current) return;
    const latest = await perform(() => contextApi.child(current.id));
    // 只刷新版本，保留用户输入；再次保存由用户显式确认覆盖。
    if (latest) {
      setCurrent(latest);
      setError(
        `已读取最新版本：${latest.displayName}，${describeAge(latest.age)}。当前输入已保留，请核对后保存。`,
      );
    }
  }

  return (
    <form
      onSubmit={(event) => {
        void submit(event);
      }}
      aria-busy={pending}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="child-name">昵称</FieldLabel>
          <Input
            id="child-name"
            autoFocus
            autoComplete="off"
            maxLength={80}
            required
            value={name}
            disabled={pending}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <AgeFields value={age} onChange={setAge} disabled={pending} />
        {error ? (
          <Alert role="status">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-wrap justify-end gap-3">
          {current ? (
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                void reload();
              }}
            >
              读取最新版本
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onCancel}
          >
            取消
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? '正在保存…' : '保存档案'}
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
