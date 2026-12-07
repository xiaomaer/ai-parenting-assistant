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
  const command = args.shift();
  if (
    !command ||
    !['validate', 'import', 'status', 'withdraw'].includes(command)
  ) {
    throw new KnowledgeError(
      'INVALID_ARGUMENTS',
      '操作必须为 validate、import、status 或 withdraw',
    );
  }
  const allowed =
    command === 'validate'
      ? ['file']
      : command === 'import'
        ? ['file', 'expected-revision']
        : command === 'status'
          ? ['source']
          : ['source', 'expected-revision', 'reason'];
  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      args,
      options: Object.fromEntries(
        allowed.map((key) => [key, { type: 'string' as const }]),
      ),
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    throw new KnowledgeError('INVALID_ARGUMENTS', '命令参数无效');
  }

  const string = (key: string) =>
    typeof values[key] === 'string' ? (values[key] as string) : undefined;

  const manifest = ['validate', 'import'].includes(command)
    ? await readManifest(string('file'))
    : null;
  if (command === 'validate')
    return {
      valid: true,
      sourceId: manifest!.sourceId,
      version: manifest!.version,
      message: '结构及准入字段通过；不代替人工批准，未写入数据库',
    };
  const sourceId = manifest?.sourceId ?? string('source');
  const revision = string('expected-revision');
  const reason = string('reason');
  if (
    !sourceId ||
    (command !== 'status' && (!revision || !/^\d+$/.test(revision))) ||
    (command === 'withdraw' && !reason)
  ) {
    throw new KnowledgeError(
      'INVALID_ARGUMENTS',
      '缺少来源、状态版本或撤下原因',
    );
  }
  // 只读清单校验在以上返回，不加载数据库模块或认证 / 模型配置。
  const { createKnowledgeRepository, checkRevision, checkSource } =
    await import('./repository.js');
  checkSource(sourceId);
  if (command !== 'status') checkRevision(Number(revision));
  const { readDatabaseUrl } = await import('../config.js');
  const { createDatabase } = await import('../db/client.js');
  const { db, pool } = createDatabase(readDatabaseUrl());
  try {
    const repository = createKnowledgeRepository(db);
    if (command === 'status') return await repository.status(sourceId);
    if (command === 'import')
      return await repository.import(manifest, Number(revision));
    return await repository.withdraw(sourceId, Number(revision), reason!);
  } finally {
    await pool.end();
  }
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
            'MAINTENANCE_FAILED',
            '维护操作失败，请查询资料状态并检查配置或数据库',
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
