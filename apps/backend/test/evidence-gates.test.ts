import assert from 'node:assert/strict';
import test from 'node:test';
import { gates, arms } from './helpers/evidence-gates.js';

function run(q: string, rows: [string, number][]) {
  return gates(
    q,
    rows.map(([text, score], index) => ({
      index,
      score,
      chunk: { ref: String(index), text, textHash: text, limitations: '' },
    })),
    0.7674939126515937,
  );
}

test('原线、前三、分数下界、未知问法与正文去重', () => {
  const q = '怎么教孩子轮流？';
  const text = '可以轮流玩。';
  const result = run(q, [
    [text, 0.7],
    [text, 0.68],
    ['可以轮流玩积木。', 0.65],
    ['可以轮流玩球。', 0.64],
  ]);
  assert.deepEqual(result.A.refs, []);
  assert.deepEqual(result.B.refs, ['0', '2']);
  assert.deepEqual(result.C.refs, ['0']);
  assert.deepEqual(result.D.refs, ['0']);
  for (const arm of arms) {
    assert.deepEqual(
      run('这是哪本笔记？', [['建议保留笔记。', 0.74]])[arm].refs,
      [],
    );
    assert.deepEqual(
      run(q, [
        ['无', 0.76],
        ['无', 0.75],
        ['无', 0.74],
        [text, 0.73],
      ])[arm].refs,
      [],
    );
  }
  assert.deepEqual(run('身体信号有哪些？', [['心跳加速。', 0.719]]).C.refs, []);
});
test('按缺项补齐两问，保留原片；事实缺口不由动作代替', () => {
  const two = run('孩子抢了玩具，怎么处理玩具？怎么跟他道歉？', [
    ['抢玩具时要立即介入。', 0.85],
    ['家长可以向孩子道歉。', 0.71],
  ]);
  assert.deepEqual(two.A.missing, ['修复沟通']);
  assert.deepEqual(two.D, { refs: ['0', '1'], missing: [] });
  const part = run('如何陪读？每天至少几分钟？', [
    ['亲子共读时可以提问。', 0.7],
  ]);
  assert.deepEqual(part.D, { refs: ['0'], missing: ['时长'] });
  const fact = run('学费多少钱？', [['学费为300元。', 0.74]]);
  assert.deepEqual(fact.B.refs, ['0']);
  assert.deepEqual(fact.C.refs, []);
  assert.deepEqual(fact.D.refs, []);
});
