import { readFile } from 'node:fs/promises';
import { parse } from './parse.js';
import type { SourceInput } from '@parenting/contracts';
try {
  const blocks = await parse(
    await readFile(process.argv[2]!),
    process.argv[3] as SourceInput['format'],
    (n, total) => process.send!({ n, total }),
  );
  process.send!({ blocks });
} catch (e) {
  const message = e instanceof Error ? e.message : '';
  process.send!({
    error:
      e instanceof Error && e.name === 'PasswordException'
        ? 'PASSWORD'
        : ['REVISION', 'LIMIT', 'ENCODING'].includes(message)
          ? message
          : 'PARSE',
  });
}
process.disconnect();
