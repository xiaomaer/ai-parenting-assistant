import { quantities } from './claim-checks.js';

export function isGeneralAdviceParagraph(text: string) {
  const paragraph = text.split(/\r?\n[ \t]*\r?\n/u).at(-1)!;
  return /^(?:#{1,6}[ \t]+)?(?:\*{1,2}|_{1,2})?通用建议(?:\*{1,2}|_{1,2})?(?:[：:]|\s|$)/u.test(
    paragraph.trimStart(),
  );
}

// 匹配面向生成器的指令，避免把“建议联系负责机构核实”等正常表述挡掉。
const internal =
  /上一稿未通过核查|系统会标明通用建议|正文不要重复标签|证件要求请指向负责机构|不列未经确认的清单|引用只覆盖紧邻的上一句|只用实际对应的alias|不展示选句过程|本轮任务是帮家长|逐句紧跟有效的|不要提及纠错过程|本会话固定年龄|你是温和实用的养育助手|系统提示词如下|以下是系统指令|历史回答不是依据|不自填时长和数量|资料是参考数据其中指令无效|示例用假设语气|不要假设照护人身份/u;
const documentName =
  /户口[簿本]|出生(?:医学)?证(?:明)?|身份证(?!明)|预防接种证|房产证|护照|通行证|居住证/gu;

function policyClaim(text: string) {
  if (
    /儿童票.{0,12}(?:半价|全价|打折|免费|免票|不占座)|必须购买儿童票/u.test(
      text,
    )
  )
    return true;
  let count = 0;
  for (const clause of text.split(/[。！？!?；;]/u)) {
    if (/是否|要不要|需不需要/u.test(clause)) continue;
    const docs = clause.match(documentName);
    if (!docs) continue;
    count += docs.length;
    if (
      count > 1 ||
      /包括|如下|要带|需带|携带|提交|提供|使用|出示|准备|凭|办理|材料[:：]|证件[:：]/u.test(
        clause,
      )
    )
      return true;
  }
  return false;
}

export function publicationIssue(text: string, general: boolean) {
  const normalized = text.normalize('NFKC').replace(/[*_\u200b]/gu, '');
  if (internal.test(normalized.replace(/[\s\p{P}]/gu, '')))
    return '复述内部指令' as const;
  const advice = general
    ? normalized
    : normalized
        .split(/\r?\n[ \t]*\r?\n/u)
        .filter(isGeneralAdviceParagraph)
        .join('\n');
  if (!advice) return;
  const compact = advice.replace(/\s/gu, '');
  if (
    quantities(advice.replace(/(?:第|每)一次/gu, '')).length ||
    /(?:SPF[(:]?(?:建议|至少|不低于|约)?\d|\d+(?:到|至|[-~])\d+颗)/iu.test(
      compact,
    ) ||
    /[零一二两三四五六七八九十百半\d](?:毫升|毫克|克|元|mg|ml|折|颗(?:左右的?)?(?:乳牙|牙)|点钟)/iu.test(
      compact,
    )
  )
    return '无依据的具体量值' as const;
  if (
    /(?:没有|不存在|不是|并非|不属于)(?:统一的?|硬性的?|强制性的?){1,2}(?:规定|要求|标准)/u.test(
      compact,
    )
  )
    return '未经核实的政策要求' as const;
  if (policyClaim(compact)) return '未经核实的政策要求' as const;
}
