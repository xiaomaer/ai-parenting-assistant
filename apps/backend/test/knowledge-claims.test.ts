import assert from 'node:assert/strict';
import test from 'node:test';
import { CitationParser } from '../src/runs/citations.js';
import { supportedDetails } from '../src/knowledge/claim-checks.js';

const evidence = [
  {
    id: 'a',
    text: '先说“这辆车开回车库，就一起收积木”。可以等五至十分钟，重复两次。',
  },
  { id: 'b', text: '距离 15 厘米，停留 15 分钟。可以说“我们休息吧”。' },
];

function check(raw: string, sources = evidence) {
  const p = new CitationParser(sources.map((r) => r.id));
  p.push(raw, true);
  return supportedDetails(p.text, p.citations, sources);
}

const reading = [
  { id: 'a', text: '孩子停在喜欢的画面时，等他看完再翻，不催促。' },
  { id: 'b', text: '只有孩子主动邀请时，才可以加入游戏。' },
  { id: 'c', text: '收拾前先预告，可能有助于减少争执。可以等待五分钟。' },
];

test('KC08 否定只约束相应动作，无关引用和其他否定不能掩盖反转', () => {
  for (const sentence of [
    '应该催促孩子看完。[cite:K1]',
    '不要打断，但可以催促他。[cite:K1][cite:K2]',
    '别催促孩子，过一会儿再催促他。[cite:K1]',
    '不能不催促他。[cite:K1]',
  ])
    assert.equal(check(sentence, reading), false, sentence);
  assert.ok(check('提醒一下，别催促他。[cite:K1]', reading));
  assert.ok(check('先不要急着催促。[cite:K1]', reading));
  assert.ok(check('不能一直催促。[cite:K1]', reading));
  assert.ok(check('先预告。[cite:K3]\n\n通用建议：效果未必更好。', reading));
});

test('KC10 区分必要条件、简述和扩大适用范围', () => {
  for (const sentence of [
    '孩子停在喜欢的画面时，可以直接翻页。[cite:K1]',
    '可以加入游戏。[cite:K2][cite:K1]',
    '只要家长愿意，就可以加入游戏。[cite:K2]',
    '不等他看完就翻页。[cite:K1]',
    '孩子没有主动邀请也能加入游戏。[cite:K2]',
    '只有家长主动邀请时才可以加入游戏。[cite:K2]',
    '不用等孩子主动邀请后再加入游戏。[cite:K2]',
  ])
    assert.equal(check(sentence, reading), false, sentence);
  for (const sentence of [
    '孩子停在喜欢的画面时，等他看完再翻，不要催促。[cite:K1]',
    '等孩子看完以后再翻页，别催促他。[cite:K1]',
    '只有孩子主动邀请时，才可以加入游戏。[cite:K2]',
    '等孩子主动邀请后再加入游戏。[cite:K2]',
    '加入游戏前先等孩子主动邀请。[cite:K2]',
  ])
    assert.ok(check(sentence, reading), sentence);
});

test('条件中的否定状态不是禁令，普通条件不能扩大为一律适用', () => {
  const limited = [
    { id: 'a', text: '如果孩子不愿意，可以暂停。等孩子愿意再继续。' },
  ];
  assert.ok(check('等孩子愿意再继续。[cite:K1]', limited));
  assert.ok(check('可以暂停。[cite:K1]', limited));
  assert.equal(check('任何时候都要暂停。[cite:K1]', limited), false);
  assert.equal(check('直接继续。[cite:K1]', limited), false);
});

test('UF02 效果须来自同一资料，不能更换效果或把可能改成保证', () => {
  for (const sentence of [
    '一起看绘本能显著提升孩子的注意力。[cite:K1]',
    '收拾前先预告，一定能减少争执。[cite:K3]',
    '收拾前先预告，有助于提升专注力。[cite:K3]',
    '收拾前先预告，可能有助于减少争执。[cite:K1]',
    '等五分钟，孩子就会更配合。[cite:K3]',
    '这样一定会让孩子安静下来。[cite:K3]',
    '先唱歌，可能有助于减少争执。[cite:K3]',
    '收拾前先预告，能减少争执。[cite:K3]',
  ])
    assert.equal(check(sentence, reading), false, sentence);
  assert.ok(check('收拾前先预告，可能有助于减少争执。[cite:K3]', reading));
  assert.ok(check('先预告，也许能减少争执。[cite:K3]', reading));
  assert.ok(check('收拾前先预告可能有助于减少争执。[cite:K3]', reading));
  assert.ok(check('可以先预告，但不能保证孩子会更配合。[cite:K3]', reading));
  assert.ok(
    check('收拾前先预告，可能有助于减少争执。[cite:K1][cite:K3]', reading),
  );
  assert.equal(
    check('距离15厘米，可能有助于减少争执。[cite:K1][cite:K2]', [
      evidence[1]!,
      reading[2]!,
    ]),
    false,
  );
});

test('KC08 核对完整数字、范围、单位和常见汉字数字，保留自然转述', () => {
  for (const raw of [
    '游戏快结束时可以提前预告。[cite:K1]',
    '可以等 ５–１０ 分钟，重复 2 次。[cite:K1]',
    '停留十五分钟。[cite:K2]',
    '1. 30 月龄的孩子，可以先提醒一下。[cite:K1]',
    '先问问他，下一次想怎么玩。[cite:K1]',
    '可以说：「这辆车开回车库，就一起收积木。」[cite:K1]',
    '先提醒他。[cite:K1] 可以说“我们休息吧”。[cite:K2]',
    '可以说“我们休息吧”。[cite:K1][cite:K2]',
  ])
    assert.ok(check(raw), raw);
  for (const raw of [
    '提前5分钟。[cite:K2]',
    '等10分钟。[cite:K1]',
    '等5至15分钟。[cite:K1]',
    '重复三次。[cite:K1]',
    '等半小时。[cite:K1]',
    '距离1.5厘米。[cite:K2]',
    '提前 **5** 分钟。[cite:K1]',
    '成功率 80%。[cite:K1]',
    '先提醒。[cite:K1]\n\n**通用建议：** 等五分钟。',
    '提前5分钟。然后再预告。[cite:K1]',
    '等五分钟。',
  ])
    assert.equal(check(raw), false, raw);
});

test('KC10 只看当前句实际引用，禁止跨片段拼接量值和直接引语', () => {
  for (const raw of [
    '停留 15 分钟。[cite:K1]',
    '先说“我们休息吧”。[cite:K1]',
    '可以说“先玩一会儿。我们休息吧！”[cite:K2]',
    '先说"再玩一会儿"。[cite:K1]',
    '重复两次，停留15分钟。[cite:K1] [cite:K2]',
    '距离15厘米。[cite:K2] 重复两次。[cite:K2]',
  ])
    assert.equal(check(raw), false, raw);
  assert.equal(check('距离15厘米。再重复两次。[cite:K1]'), true);
  assert.equal(check('可以尝试安静等待。'), true);
  assert.equal(supportedDetails('通用建议：等五分钟。', [], []), true);
});

test('列表序号不与时长合并，范围不能用两个不同位置的量值拼凑', () => {
  const source = [
    { id: 'a', text: '先等待五分钟。第二步预留十分钟。成功率百分之八十。' },
  ];

  const allowed = (text: string) => supportedDetails(text, [], source);

  assert.ok(allowed('1. 5 分钟后再尝试。'));
  assert.ok(allowed('成功率80%。'));
  assert.equal(allowed('5 分钟到 10 分钟后再试。'), false);
  assert.equal(allowed('提前五分钟至十五分钟。'), false);
  assert.equal(allowed('第 7 分钟开始。'), false);
  assert.equal(allowed('等待5分钟到10分钟。'), false);
});

test('引用范围不因换行或话术内句号逃过核查，支持同一范围的两种写法', () => {
  const p = new CitationParser(['a']);
  p.push('等待 5 分钟至 10 分钟。[cite:K1]', true);
  assert.ok(supportedDetails(p.text, p.citations, evidence));
  assert.equal(check('可以说：“试试另一种方法。我们休息吧。”[cite:K2]'), false);
  assert.equal(check('可以说：“先收积木。”\n[cite:K1]'), false);
});

test('同句并列来源各自报告首项失败，不拼凑话术与量值', async () => {
  const { detailFailure } = await import('../src/knowledge/claim-checks.js');

  const inspect = (raw: string) => {
    const parser = new CitationParser(evidence.map((s) => s.id));
    parser.push('先停下。[cite:K1]' + raw, true);
    return detailFailure(parser.text, parser.citations, evidence)?.diagnostic;
  };

  assert.deepEqual(
    inspect('等15分钟，说「这辆车开回车库，就一起收积木」。[cite:K1][cite:K2]'),
    { citation: 2, failures: ['quantity', 'quote'] },
  );
  assert.deepEqual(inspect('这样一定能提高专注力。[cite:K1]'), {
    citation: 2,
    failures: ['effect'],
  });
  assert.deepEqual(inspect('学费为100元。[cite:K1]'), {
    citation: 2,
    failures: ['fact'],
  });
  assert.equal(inspect('说「我们休息吧」。[cite:K1][cite:K2]'), undefined);
});

test('晚间常规按实际引用保留示例语气，后文提醒和另段举例不能代替', async () => {
  const { detailFailure } = await import('../src/knowledge/claim-checks.js');
  const routine = '每晚收拾玩具，然后上床睡觉';
  const end = '，时间快到时可以提前提醒。';
  const sources = [
    { id: 'a', text: '建立常规，例如' + routine + end },
    { id: 'b', text: routine + end },
  ];

  const inspect = (raw: string) => {
    const p = new CitationParser(['a', 'b']);
    p.push(raw, true);
    return detailFailure(p.text, p.citations, sources);
  };

  for (const line of [
    routine,
    '例如每晚必须收拾玩具，然后上床睡觉',
    '可以先商量，' + routine,
    '每晚定时收拾玩具，然后上床睡觉',
    '睡前收玩具，然后上床睡觉',
    '比如每晚收玩具，也必须每晚收拾玩具',
  ]) {
    const result = inspect(
      '建立常规，' + line + end + '[cite:K1]\n\n通用建议：比如，一起商量。',
    );
    assert.deepEqual(result?.diagnostic, {
      citation: 1,
      failures: ['example'],
    });
  }
  for (const line of [
    '例如' + routine,
    '比如：' + routine,
    '可以' + routine,
    '每晚可以收拾玩具，然后上床睡觉',
    '建立常规',
  ])
    assert.equal(inspect(line + end + '[cite:K1]'), undefined);
  assert.equal(inspect(routine + end + '[cite:K2]'), undefined);
  assert.equal(
    inspect('比如，先商量。[cite:K2]' + routine + end + '[cite:K1]')?.diagnostic
      ?.citation,
    2,
  );
});
