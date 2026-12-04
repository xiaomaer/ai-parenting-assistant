export function readServerConfig(env: NodeJS.ProcessEnv = process.env) {
  const portText = env.BACKEND_PORT ?? '3000';
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('BACKEND_PORT 必须为 1–65535 的整数');
  }
  const host = env.BACKEND_HOST ?? '127.0.0.1';
  if (!host.trim()) throw new Error('BACKEND_HOST 不能为空');
  return { host, port };
}
