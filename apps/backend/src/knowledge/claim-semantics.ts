// 仅比较引用句中的显式表达。传入的正文已经过 NFKC 和空白归一化。
function actionText(text: string) {
  return text
    .replace(/宝宝|小朋友|(?<!其)[他她]/gu, '孩子')
    .replace(/孩子的/gu, '')
    .replace(/(\p{Script=Han})\1/gu, '$1');
}

// “别的玩具”中的“别”不是禁令，不能把“的玩”当成受限动作。
const prohibition =
  /(?:不要|不能|不应当?|不可|不得|不必|不宜|不需要|不用|不去|不|别(?!的)|避免|禁止)(?:再|去|急着|直接|继续|随意|过度|一直|试图)*/u;
const denied = new RegExp(prohibition.source + '$', 'u');
const restricted = new RegExp(
  prohibition.source + '(\\p{Script=Han}{2})',
  'gu',
);
const unconditional =
  /无论|不管|不论|总是|任何时候|一律|每次都|都必须|都应该|都要|无条件/u;
const conditions =
  /(?:只有([^,。;:!?]{1,32}?),?才|等到?([^,。;:!?]{1,32}?),?再|(?:如果|若)[^,。;:!?]{1,32},)(?:可以|能够|应该|需要|一起|能|可|要|先|就)*(\p{Script=Han}{1,2})/gu;

// 限制只跟随原动作。不要把同句话里对另一个动作的否定当作依据。
export function contradictsSource(sentence: string, source: string) {
  const claim = actionText(sentence);
  const body = actionText(source);
  // “如果孩子不愿意”描述前提，不代表禁止“愿意”。
  // “不守规的后果”是行为描述，不能据此否定同句的“遵守规则”。
  const instructions = body
    .replace(/不(?:守规矩?|遵守规则)的后果/gu, '违规的后果')
    .replace(/(?:如果|若|只有)[^,。;:!?]+,/gu, ',');
  for (const [, action] of instructions.matchAll(restricted)) {
    for (
      let i = claim.indexOf(action!);
      i >= 0;
      i = claim.indexOf(action!, i + 1)
    ) {
      const prefix = claim.slice(0, i);
      if (!denied.test(prefix) || /(?:不能|不得)不$/u.test(prefix)) return true;
    }
  }

  for (const [, only, wait, action] of body.matchAll(conditions)) {
    const index = claim.indexOf(action!);
    if (index < 0) continue;
    const prefix = claim.slice(0, index);
    if (denied.test(prefix)) continue;
    if (unconditional.test(prefix)) return true;
    const condition = only ?? wait;
    if (!condition) continue;
    const key = condition.replace(/(?:的时候|以后|之后|了|时|后)$/u, '');
    const before = claim
      .slice(index)
      .match(/^\p{Script=Han}{1,12}前,?先?等到?(.+)/u);
    if (before?.[1]?.startsWith(key)) continue;
    const start = prefix.lastIndexOf(key);
    if (
      start < 0 ||
      /(?:不必|不用|无需|不|没|没有|未)(?:等到?)?$/u.test(
        prefix.slice(0, start),
      )
    )
      return true;
    if (!/(?:才|再|后|方可)/u.test(prefix.slice(start + key.length)))
      return true;
  }
  return false;
}

const effect =
  /建立(?=.{0,12}信心)|有助于|能(?:够)?让|就会|保证|一定(?:能|会)|必然|显著|提升|提高|增强|促进|改善|减少|缓解|更(?:快|好|早|容易|愿意|配合|专注|主动|有效|安心|顺利)/u;

// 取同一小句的前半段，或紧邻逗号前的动作，不跨句借用相同效果。
function effects(text: string) {
  return text.split(/[。;:!?]/u).flatMap((sentence) =>
    sentence.split(',').flatMap((clause, i, clauses) => {
      const index = clause.search(effect);
      if (index < 0) return [];
      const prefix = clause.slice(0, index);
      if (/(?:不能|无法|不一定|未必|没有证据|并不|不会|不)$/u.test(prefix))
        return [];
      const qualifier = prefix.match(
        /(?:可能|或许|也许|一定|肯定)?(?:可以|能够?|会)?$/u,
      );
      const start = qualifier?.index ?? index;
      const action = clause.slice(0, start) || clauses[i - 1] || '';
      const result = clause
        .slice(start)
        .replace(/^(?:可能|也许|或许)(?:有助于|能够?|会)?/u, '可能');
      return [{ action, result }];
    }),
  );
}

export function supportedEffects(sentence: string, source: string) {
  const claimed = effects(sentence);
  if (!claimed.length) return true;
  const given = effects(source);
  return claimed.every(({ action, result }) =>
    given.some(
      (item) =>
        result === item.result &&
        (item.action === action ||
          (action.length >= 2 && item.action.includes(action)) ||
          (item.action.length >= 2 && action.includes(item.action))),
    ),
  );
}
