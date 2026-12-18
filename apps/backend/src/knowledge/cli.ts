import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { KnowledgeError } from './errors.js';
import { parseManifest } from './manifest.js';

async function readManifest(path: string | undefined) {
  if (!path)
    throw new KnowledgeError('INVALID_ARGUMENTS', '请提供本地资料清单路径');
  let input: unknown;
  try {
    const data = await readFile(path);
    if (data.length > 512000) throw new Error();
    input = JSON.parse(data.toString('utf8'));
  } catch {
    throw new KnowledgeError(
      'INVALID_FILE',
      '无法读取资料清单，需为 500 KB 以内的 UTF-8 JSON',
    );
  }
  return parseManifest(input);
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--') args.shift();
  if (args.shift() !== 'validate')
    throw new KnowledgeError(
      'INVALID_ARGUMENTS',
      '仅支持本地清单校验 validate，资料维护请使用新版知识库',
    );
  let file: string | undefined;
  try {
    file = parseArgs({
      args,
      options: { file: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    }).values.file;
  } catch {
    throw new KnowledgeError('INVALID_ARGUMENTS', '命令参数无效');
  }
  const manifest = await readManifest(file);
  return {
    valid: true,
    sourceId: manifest.sourceId,
    version: manifest.version,
    message: '结构及准入字段通过，仍需人工批准，未写入数据库',
  };
}

void main()
  .then((result) => {
    console.info(JSON.stringify(result));
  })
  .catch((error: unknown) => {
    const failure =
      error instanceof KnowledgeError
        ? error
        : new KnowledgeError(
            'INVALID_MANIFEST',
            '清单校验失败，请检查文件内容',
          );
    console.error(
      JSON.stringify({
        code: failure.code,
        message: failure.message,
        fields: failure.fields,
      }),
    );
    process.exitCode = 1;
  });
