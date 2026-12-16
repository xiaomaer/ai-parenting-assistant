import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  AccountDeletionPreview,
  AccountDeletionReceipt,
} from '@parenting/contracts';
import { FeedbackAlert } from '@/components/feedback-alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { contextRequest, ContextRequestError } from '@/lib/context-api';
import { DeletionImpact } from './deletion-result';
import {
  accountDeletionReceiptPath,
  forgetAccountDeletionToken,
  storeAccountDeletionToken,
} from './account-receipt-storage';

export function AccountDeletionDialog({
  onDismiss,
  restoreFocus,
}: {
  onDismiss: () => void;
  restoreFocus: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [preview, setPreview] = useState<AccountDeletionPreview | null>(null);
  const [error, setError] = useState('');
  const confirmation = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void contextRequest<AccountDeletionPreview>('/account-deletion/preview', {
      method: 'POST',
      body: {},
      signal: controller.signal,
    }).then(
      (plan) => {
        if (controller.signal.aborted) return;
        setPreview(plan);
        setLoading(false);
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : '暂时无法获取预览');
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [attempt]);

  function loadPreview() {
    setError('');
    setLoading(true);
    setAttempt((value) => value + 1);
  }

  function dismiss() {
    if (!confirmation.current) onDismiss();
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || confirmation.current) return;
    const form = event.currentTarget;
    const password = new FormData(form).get('password');
    if (typeof password !== 'string' || !password) return;
    if (Date.parse(preview.expiresAt) <= Date.now()) {
      setPreview(null);
      setError('注销预览已失效，请重新核对范围');
      return;
    }
    const { receiptToken, previewToken } = preview;
    if (!storeAccountDeletionToken(receiptToken)) {
      setError('当前标签页无法保存回执凭证，请在允许会话存储的窗口重试');
      return;
    }

    form.reset();
    confirmation.current = true;
    setSubmitting(true);
    setError('');
    try {
      await contextRequest<AccountDeletionReceipt>(
        '/account-deletion/confirm',
        {
          method: 'POST',
          body: { previewToken, receiptToken, password },
        },
      );
      window.location.replace(accountDeletionReceiptPath);
    } catch (cause) {
      if (
        !(cause instanceof ContextRequestError) ||
        cause.status === 0 ||
        cause.status === 401 ||
        cause.status >= 500
      ) {
        window.location.replace(accountDeletionReceiptPath);
        return;
      }
      forgetAccountDeletionToken(receiptToken);
      if (cause.status === 409) setPreview(null);
      form.querySelector('input')?.focus();
      setError(cause.message);
      confirmation.current = false;
      setSubmitting(false);
    }
  }

  const affected = preview?.affected;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        showCloseButton={!submitting}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>注销账号并清理数据</DialogTitle>
          <DialogDescription>
            账号、登录凭据和养育资料将永久删除，所有设备会退出登录。
          </DialogDescription>
        </DialogHeader>
        {loading ? <p role="status">正在核对清理范围…</p> : null}
        {affected ? (
          <DeletionImpact
            entries={[
              ['孩子档案', affected.profiles],
              ['会话及历史', affected.conversations],
              ['行动卡', affected.actions],
              ['长期记忆', affected.memories],
              ['将停止的回答', affected.activeRuns],
              ['分类关注', affected.categoryFollows],
              ['将退出的登录', affected.sessions],
            ]}
          />
        ) : null}
        <p className="text-sm text-muted-foreground">
          回执确认在线主库清理。旧备份按保留规则到期，供应商已有记录按各自规则处理。
        </p>
        {error ? (
          <FeedbackAlert type="error" title="注销尚未完成">
            {error}
          </FeedbackAlert>
        ) : null}
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            void confirm(event);
          }}
          aria-busy={submitting}
        >
          {preview ? (
            <div className="grid gap-2">
              <Label htmlFor="account-deletion-password">当前密码</Label>
              <Input
                id="account-deletion-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={128}
                disabled={submitting}
              />
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={dismiss}
            >
              取消
            </Button>
            {preview ? (
              <Button type="submit" variant="destructive" disabled={submitting}>
                {submitting ? '正在注销…' : '确认注销'}
              </Button>
            ) : !loading ? (
              <Button type="button" onClick={loadPreview}>
                重新核对范围
              </Button>
            ) : null}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
