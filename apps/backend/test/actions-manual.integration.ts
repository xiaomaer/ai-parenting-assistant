import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createDatabase } from '../src/db/client.js';
import { readDatabaseUrl } from '../src/config.js';

test(
  'T12 功能执行器：完整新闭环及中断清理（main生成基线，外部传输替身）',
  { timeout: 120000 },
  async (t) => {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const adminUrl = new URL(
      readDatabaseUrl({ DATABASE_URL: process.env.TEST_DATABASE_URL }),
    );
    assert.match(adminUrl.pathname, /_test$/);
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(adminUrl.hostname));
    const admin = createDatabase(adminUrl.toString());
    t.after(() => admin.pool.end());
    for (const scenario of ['complete', 'inflight_terminate']) {
      await t.test(scenario, async (t) => {
        const directory = await mkdtemp(join(tmpdir(), 't12-manual-'));
        const output = join(directory, 'mock-evidence.json');
        const child = spawn(
          process.execPath,
          [
            '--import',
            'tsx',
            '--import',
            './apps/backend/test/helpers/manual-google-preload.ts',
            './apps/backend/test/manual/actions-real.ts',
            '--execute',
          ],
          {
            cwd: root,
            env: {
              ...process.env,
              T12_MANUAL_LOCAL_TEST: 'true',
              T12_MANUAL_LOCAL_HOLD: String(scenario === 'inflight_terminate'),
              T12_REAL_APPROVED: 'true',
              T12_REAL_OUTPUT: output,
              GOOGLE_GENERATIVE_AI_API_KEY: 'synthetic-manual-key',
              GOOGLE_MODEL_ID: 'gemini-3.1-flash-lite',
              CHAT_PROTOCOL: 'google',
              CHAT_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta',
              CHAT_API_KEY: 'synthetic-manual-key',
              CHAT_MODEL_ID: 'gemini-3.1-flash-lite',
              CHAT_REASONING_EFFORT: 'default',
              MODEL_PROJECT_ALIAS: 'manual-test',
              MODEL_RPM: '1000',
              MODEL_TPM: '50000000',
              MODEL_RPD: '10000',
              KNOWLEDGE_MINIMUM_SIMILARITY: '0.5',
              EMBEDDING_PROTOCOL: 'google',
              EMBEDDING_BASE_URL:
                'https://generativelanguage.googleapis.com/v1beta',
              EMBEDDING_API_KEY: 'synthetic-manual-key',
              EMBEDDING_MODEL_ID: 'gemini-embedding-001',
              EMBEDDING_DIMENSIONS: '768',
              EMBEDDING_PROJECT_ALIAS: 'manual-test',
              EMBEDDING_RPM: '1000',
              EMBEDDING_TPM: '50000000',
              EMBEDDING_RPD: '10000',
            },
            stdio: ['pipe', 'pipe', 'pipe'],
          },
        );
        const changes = new EventEmitter();
        const events: {
          event?: string;
          caseId?: string;
          phase?: string;
          runId?: string;
        }[] = [];
        let closed = false;
        let stderr = '';
        child.stderr.on('data', (data) => {
          stderr += String(data);
        });
        const lines = createInterface({ input: child.stdout });
        lines.on('line', (line) => {
          events.push(JSON.parse(line));
          changes.emit('change');
        });
        const exited = new Promise<number | null>((resolve) =>
          child.once('close', (code) => {
            closed = true;
            changes.emit('change');
            resolve(code);
          }),
        );
        t.after(async () => {
          if (!closed) child.kill('SIGTERM');
          await exited;
          lines.close();
          await rm(directory, { recursive: true, force: true });
        });

        async function notice(event: string, count: number) {
          while (events.filter((item) => item.event === event).length < count) {
            assert.equal(closed, false, stderr);
            await once(changes, 'change', {
              signal: AbortSignal.timeout(75000),
            });
          }
          return events.filter((item) => item.event === event)[count - 1]!;
        }

        if (scenario === 'inflight_terminate') {
          await notice('mock.http', 1);
          child.kill('SIGTERM');
        }
        assert.equal(await exited, scenario === 'complete' ? 0 : 143, stderr);
        const evidence = JSON.parse(await readFile(output, 'utf8'));
        assert.equal(
          evidence.status,
          scenario === 'complete' ? 'functional-complete' : 'stopped',
        );
        assert.equal(evidence.cleanup, true);
        assert.deepEqual(evidence.cleanupErrors, []);
        const expected = scenario === 'complete' ? 10 : 1;
        assert.equal(evidence.http.length, expected);
        assert.equal(
          events.filter((item) => item.event === 'mock.http').length,
          expected,
        );
        if (scenario === 'complete') {
          assert.equal(
            evidence.cases.filter(
              (item: { kind: string }) => item.kind === 'round',
            ).length,
            4,
          );
          const zeroCalls = evidence.cases.filter(
            (item: { kind: string }) => item.kind === 'zero-network-operations',
          );
          assert.deepEqual(
            zeroCalls.map((item: { httpDelta: number }) => item.httpDelta),
            [0, 0],
          );
          assert.deepEqual(
            zeroCalls.map(
              (item: { backgroundVersion: number }) => item.backgroundVersion,
            ),
            [1, 2],
          );
        }
        for (const name of evidence.databases)
          assert.match(name, /^parenting_rag_[a-f0-9]{32}_test$/);
        assert.equal(
          evidence.databases.length,
          scenario === 'complete' ? 2 : 1,
        );
        assert.equal(
          (
            await admin.pool.query(
              'SELECT datname FROM pg_database WHERE datname=ANY($1::text[])',
              [evidence.databases],
            )
          ).rowCount,
          0,
        );
      });
    }
  },
);
