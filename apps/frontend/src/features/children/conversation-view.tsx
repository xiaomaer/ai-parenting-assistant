import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { describeAge, getAgeError, needsAgeConfirmation, type ConversationDetail } from '@parenting/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { contextApi } from '@/lib/context-api';
import { childDialogNavigation } from '@/lib/child-dialog-routes';
import { AgeFields, ageDraft, readAge } from './age-fields';

export function ConversationView({ detail, pending, perform, onUpdated }: {
  detail: ConversationDetail; pending: boolean; perform: <T>(action: () => Promise<T>) => Promise<T | null>; onUpdated: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const location = useLocation();
  const [draft, setDraft] = useState(() => ageDraft(detail.age));
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    const age = readAge(draft);
    const message = getAgeError(age);
    setError(message);
    if (message) return;
    const updated = await perform(() => contextApi.updateConversation(detail.id, { age, expectedVersion: detail.version }));
    if (updated) { setEditing(false); onUpdated(); }
  }
  return <div className="flex min-w-0 flex-col gap-8">
    <dl className="grid gap-5 border-y py-5 text-sm sm:grid-cols-2">
      <div><dt className="text-muted-foreground">讨论对象</dt><dd className="mt-2 break-words">{detail.subjectName}</dd></div>
      <div><dt className="text-muted-foreground">本次年龄</dt><dd className="mt-2 break-words">{describeAge(detail.age)}</dd></div>
    </dl>
    <section aria-labelledby="question-heading" className="flex flex-col gap-4">
      <h2 id="question-heading" className="text-sm text-muted-foreground">问题</h2><p className="whitespace-pre-wrap break-words leading-8">{detail.question}</p>
      <time dateTime={detail.createdAt} className="text-xs text-muted-foreground">{new Date(detail.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</time>
      <p className="text-sm text-muted-foreground">已保存，尚未生成回答。</p>
    </section>
    <section aria-label="本次背景" className="flex flex-col gap-5 border-t pt-6">
      {needsAgeConfirmation(detail.age) ? <p className="text-sm text-muted-foreground">本次手动年龄已过确认日期，继续使用前请重新确认。</p> : null}
      {editing ? <form onSubmit={event => { void submit(event); }} aria-busy={pending}><FieldGroup>
        <AgeFields value={draft} onChange={setDraft} allowUnknown disabled={pending} />
        {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
        <p className="text-sm text-muted-foreground">只修改本次年龄，不修改孩子档案。</p>
        <div className="flex flex-wrap gap-3"><Button type="submit" disabled={pending}>保存本次年龄</Button><Button type="button" variant="outline" disabled={pending} onClick={() => setEditing(false)}>取消</Button></div>
      </FieldGroup></form> : <div><Button variant="outline" disabled={pending} onClick={() => setEditing(true)}>调整本次年龄</Button></div>}
      {detail.currentChild ? <details className="text-sm"><summary className="w-fit cursor-pointer text-muted-foreground">查看孩子档案中的年龄</summary><div className="mt-4 flex flex-col gap-3"><p className="break-words">{detail.currentChild.displayName} · {describeAge(detail.currentChild.age)}</p><Link to={`/children/${detail.currentChild.id}/edit`} {...childDialogNavigation(location)} className="w-fit text-primary underline underline-offset-4">编辑孩子档案</Link></div></details> : <p className="text-xs text-muted-foreground">临时背景仅用于本次会话。</p>}
    </section>
  </div>;
}
