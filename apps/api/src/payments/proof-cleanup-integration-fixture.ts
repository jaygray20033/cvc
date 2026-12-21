import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PrismaClient } from '@prisma/client';

// Jest only (excluded by tsconfig.build.json). Run DB suites serially. Never
// grant a session variable, account or database name an exception in a trigger.
const guard = 'j75_payments_delete';
const root = join(__dirname, '../..');

function execute(sql: string) {
  execFileSync(
    process.execPath,
    [
      join(require.resolve('prisma/package.json'), '../build/index.js'),
      'db',
      'execute',
      '--stdin',
      '--schema=prisma/schema.prisma',
    ],
    { cwd: root, input: sql, stdio: ['pipe', 'ignore', 'pipe'], timeout: 15000 },
  );
}

export async function deleteFixturePayments(db: PrismaClient, ids: string[]) {
  const url = new URL(process.env.DATABASE_URL ?? '');
  const local =
    url.hostname === 'mysql' || /^cvc-j\d+-(match|clean|test|control)$/.test(url.hostname);
  const ci = process.env.GITHUB_ACTIONS === 'true' && url.hostname === 'localhost';
  if (
    !process.env.JEST_WORKER_ID ||
    process.env.RUN_DB_TESTS !== '1' ||
    !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
    !(local || ci) ||
    !/^\/cvc(_j\d+|_test)?$/.test(url.pathname) ||
    url.username !== 'cvc' ||
    url.port !== '3306'
  ) {
    throw new Error('Payment cleanup requires an isolated Docker test database');
  }
  const sql = readFileSync(
    join(root, 'prisma/migrations/20261221090000_j75_payment_proof_guards/migration.sql'),
    'utf8',
  );
  const definition = sql.match(/CREATE TRIGGER j75_payments_delete [\s\S]*?\nEND;/)?.[0];
  if (!definition) throw new Error('Missing payment guard definition');
  const verify = async () => {
    const rows = await db.$queryRaw<Array<{ db: string; body: string }>>`
      SELECT DATABASE() AS db, ACTION_STATEMENT AS body
      FROM information_schema.TRIGGERS
      WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME = ${guard}
        AND EVENT_OBJECT_TABLE = 'payments' AND ACTION_TIMING = 'BEFORE'
        AND EVENT_MANIPULATION = 'DELETE'`;
    if (
      rows.length !== 1 ||
      '/' + rows[0].db !== url.pathname ||
      !definition.endsWith(rows[0].body + ';')
    )
      throw new Error('Payment guard mismatch');
  };
  await verify();
  if (!ids.length) return;
  const where = { id: { in: ids } };
  try {
    await db.payment.deleteMany({ where });
    return;
  } catch (error) {
    if (!(error instanceof Error && error.message.includes('PAYMENT_PROOF_IMMUTABLE'))) throw error;
  }
  // Only the parent DELETE guard is briefly removed. InnoDB cascades just
  // these fixture IDs. Direct proof and attachment writes stay forbidden.
  execute('DROP TRIGGER j75_payments_delete;');
  try {
    await db.payment.deleteMany({ where });
  } finally {
    execute(definition);
    await verify();
  }
}
