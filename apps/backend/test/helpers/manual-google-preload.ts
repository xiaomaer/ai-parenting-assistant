import assert from 'node:assert/strict';

// 仅供子进程集成测试预加载；从不委托真实 fetch。
assert.equal(process.env.T12_MANUAL_LOCAL_TEST, 'true');
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  assert.equal(url.origin, 'https://generativelanguage.googleapis.com');
  console.info(JSON.stringify({ event: 'mock.http' }));
  if (process.env.T12_MANUAL_LOCAL_HOLD === 'true') {
    const signal = init?.signal;
    assert.ok(signal);
    signal.throwIfAborted();
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      });
    });
  }
  if (url.pathname.endsWith(':countTokens'))
    return Response.json({ totalTokens: 20 });
  if (url.pathname.endsWith(':embedContent'))
    return Response.json({
      embedding: { values: [1, ...Array(767).fill(0)] },
    });
  assert.ok(url.pathname.endsWith(':streamGenerateContent'));
  const body = JSON.parse(String(init?.body));
  const system = body.systemInstruction.parts
    .map((part: { text: string }) => part.text)
    .join('\n');
  const text = system.includes('"alias":"K1"')
    ? '成人与孩子面对面，沿地面轮流滚动软球，等待回应。[cite:K1]'
    : '通用建议：成人陪同沿地面轮流滚动物品，观察是否愿意参与，随时可以暂停。';
  return new Response(
    `data: ${JSON.stringify({
      candidates: [
        {
          index: 0,
          content: { role: 'model', parts: [{ text }] },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: {
        promptTokenCount: 20,
        candidatesTokenCount: 10,
        totalTokenCount: 30,
      },
    })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  );
};
