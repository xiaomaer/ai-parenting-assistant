export const PASSWORD_REQUIREMENTS =
  '密码需为 8–128 位，并同时包含数字、大写字母、小写字母和特殊符号';

// 与当前认证库使用的邮箱格式一致，不接受连续点号或缺失域名后缀。
const emailPattern =
  /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;

export function getEmailError(value: string) {
  const email = value.trim();
  if (!email) return '请输入邮箱地址';
  if (email.length > 254 || !emailPattern.test(email))
    return '请输入有效的邮箱地址，例如 name@example.com';
  return '';
}

export function getPasswordError(value: string) {
  if (!value) return '请输入密码';
  if (value.length < 8) return '密码至少需要 8 位';
  if (value.length > 128) return '密码不能超过 128 位';
  const missing: string[] = [];
  if (!/[0-9]/.test(value)) missing.push('数字');
  if (!/[A-Z]/.test(value)) missing.push('大写字母');
  if (!/[a-z]/.test(value)) missing.push('小写字母');
  if (!/[\p{P}\p{S}]/u.test(value)) missing.push('特殊符号');
  return missing.length ? `密码还需包含：${missing.join('、')}` : '';
}
