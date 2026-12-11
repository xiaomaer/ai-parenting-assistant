import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import {
  isRunResult,
  isStreamEvent,
  getActionFieldsError,
  getActionAttachmentError,
  actionAttachment,
  streamEventSchema,
  type ActionCard,
} from '@parenting/contracts';

test('T12 新结果资格严格分型：旧结果不升级，v3 才能发布新资格', async (t) => {
  const app = Fastify({
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });
  t.after(() => app.close());
  app.post('/event', { schema: { body: streamEventSchema } }, async () => ({}));
  const text = '成人陪同，沿地面轻轻滚球。';
  const legacy = {
    messageId: randomUUID(),
    answerType: 'prototype',
    prototype: true,
    saveAllowed: false,
    text,
    blocks: [
      {
        blockId: randomUUID(),
        order: 1,
        type: 'context',
        text,
        citationIds: [],
        appliesTo: 'general',
      },
    ],
  };
  const chat = {
    ...legacy,
    answerType: 'chat',
    formatVersion: 'chat-v1',
    prototype: false,
    saveAllowed: true,
    savePolicyVersion: 'user-confirmed-action-v1',
  };
  assert.ok(isRunResult(legacy));
  assert.ok(isRunResult(chat));
  assert.equal(isRunResult({ ...legacy, saveAllowed: true }), false);
  assert.equal(isRunResult({ ...chat, savePolicyVersion: 'unknown' }), false);
  assert.equal(isRunResult({ ...chat, ownerId: randomUUID() }), false);
  const envelope = {
    runId: randomUUID(),
    seq: 1,
    conversationVersion: 1,
    contextVersion: '1:0',
    type: 'answer.final',
    answerVersion: 1,
    result: chat,
  };
  for (const protocolVersion of [1, 2])
    assert.equal(isStreamEvent({ ...envelope, protocolVersion }), false);
  assert.ok(isStreamEvent({ ...envelope, protocolVersion: 3 }));
  const knowledge = {
    messageId: randomUUID(),
    answerType: 'knowledge-chat',
    policyVersion: 'knowledge-enhanced-v2',
    prototype: false,
    saveAllowed: true,
    savePolicyVersion: 'user-confirmed-action-v1',
    text: '通用建议：可以先观察。',
    retrievalStatus: 'empty',
    knowledgeProvided: false,
    citations: [],
  };
  assert.ok(isRunResult(knowledge));
  assert.equal(
    isRunResult({ ...knowledge, policyVersion: 'knowledge-enhanced-v1' }),
    false,
  );
  assert.equal(
    isStreamEvent({ ...envelope, protocolVersion: 2, result: knowledge }),
    false,
  );
  for (const result of [chat, knowledge]) {
    for (const protocolVersion of [1, 2, 3, '3', 4]) {
      const payload = { ...envelope, protocolVersion, result };
      const valid = protocolVersion === 3;
      assert.equal(isStreamEvent(payload), valid);
      assert.equal(
        (await app.inject({ method: 'POST', url: '/event', payload }))
          .statusCode,
        valid ? 200 : 400,
      );
    }
    for (const patch of [{ saveAllowed: false }, { ownerId: randomUUID() }]) {
      const payload = {
        ...envelope,
        protocolVersion: 3,
        result: { ...result, ...patch },
      };
      assert.equal(isStreamEvent(payload), false);
      assert.equal(
        (await app.inject({ method: 'POST', url: '/event', payload }))
          .statusCode,
        400,
      );
    }
  }
});

test('T12 字符与外发字节边界分开，反馈只包含选择的字段', () => {
  assert.equal(
    getActionFieldsError({ title: '滚球', steps: '成人陪同', conditions: '' }),
    '',
  );
  assert.ok(
    getActionFieldsError({ title: ' ', steps: '步骤', conditions: '' }),
  );
  assert.ok(
    getActionFieldsError({
      title: '标题',
      steps: '<script>代码</script>',
      conditions: '',
    }),
  );
  assert.equal(getActionAttachmentError('😀'.repeat(1000)), '');
  assert.ok(getActionAttachmentError('😀'.repeat(1001)));
  const card = {
    sourceCreatedAt: '2026-12-11T00:00:00.000Z',
    feedback: {
      attempt: 'tried',
      helpfulness: 'unhelpful',
      reason: '私有原因',
    },
  } as ActionCard;
  const payload = actionAttachment(card, {
    actionId: randomUUID(),
    expectedVersion: 1,
    excerpt: '选择的步骤',
    feedbackFields: ['attempt'],
  });
  assert.deepEqual(JSON.parse(payload).feedback, { attempt: 'tried' });
  assert.equal(payload.includes('私有原因'), false);
});
