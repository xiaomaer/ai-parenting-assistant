export const accountDeletionReceiptPath = '/account-deletion';
const storageKey = 'parenting:account-deletion-receipt';

export function readAccountDeletionToken() {
  try {
    const token = sessionStorage.getItem(storageKey);
    return token && /^[0-9a-f]{64}$/u.test(token) ? token : null;
  } catch {
    return null;
  }
}

export function storeAccountDeletionToken(token: string) {
  try {
    sessionStorage.setItem(storageKey, token);
    return true;
  } catch {
    return false;
  }
}

export function forgetAccountDeletionToken(token: string) {
  try {
    if (sessionStorage.getItem(storageKey) === token)
      sessionStorage.removeItem(storageKey);
  } catch {
    // 浏览器已限制访问此标签页的存储。
  }
}
