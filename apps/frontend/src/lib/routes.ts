const privatePage =
  /^\/(?:ask|account|children(?:\/new|\/[^/]+\/edit)?|conversations(?:\/[^/]+)?)$/;

export function safeReturnTo(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\')
  )
    return '/ask';
  try {
    const url = new URL(value, 'https://parenting.invalid');
    if (
      url.origin !== 'https://parenting.invalid' ||
      !privatePage.test(url.pathname)
    )
      return '/ask';
    return `${url.pathname}${url.search}`;
  } catch {
    return '/ask';
  }
}
