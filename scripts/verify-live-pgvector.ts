/**
 * Live PostgreSQL / pgvector Migration & Isolation Verification Script
 *
 * Usage:
 *   DATABASE_URL="postgres://user:pass@host:5432/db" npm run verify:live-pgvector
 *   DATABASE_URL="..." npm run verify:live-pgvector -- --require-live
 *
 * Uses `psql` (zero extra npm dependencies) to validate:
 *   1. Fresh schema creation (001 + 002)
 *   2. Idempotent re-run / upgrade safety (running 001 + 002 a second time)
 *   3. Columns (uid, collection_name, session_id, text, embedding_vec, embedding_model, embedding_dimensions)
 *   4. Partial HNSW index presence & FORCE ROW LEVEL SECURITY on both tables
 *   5. Insert, match_vector_memories RPC similarity search, cross-user RLS isolation, and cleanup delete
 */

import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  redactConnectionSecrets,
  resolvePostgresConnectionConfig,
} from '../src/lib/datastoreConfig.ts';

const requireLive = process.argv.includes('--require-live');
const pgConfig = resolvePostgresConnectionConfig(process.env);
const dbUrl = pgConfig.normalizedUrl;

function hasPsql(): boolean {
  try {
    execFileSync('psql', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function runPsqlSql(sql: string, label: string): string {
  try {
    return execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-t', '-A'], {
      input: sql,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 30_000,
    }).trim();
  } catch (err: any) {
    const stderr = redactConnectionSecrets(err?.stderr || err?.message || 'psql error');
    throw new Error(`[pgvector-verify] ${label} failed: ${stderr}`);
  }
}

function runPsqlFile(filePath: string): void {
  const abs = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Migration file missing: ${abs}`);
  }
  try {
    execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-f', abs], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000,
    });
  } catch (err: any) {
    const stderr = redactConnectionSecrets(err?.stderr || err?.message || 'psql error');
    throw new Error(`[pgvector-verify] Migration ${filePath} failed: ${stderr}`);
  }
}

async function main() {
  if (!pgConfig.present) {
    const msg =
      '[pgvector-verify] MISSING — Neither DATABASE_URL nor SUPABASE_DB_URL is configured in this environment.';
    if (requireLive) {
      console.error(`${msg} (--require-live set)`);
      process.exit(1);
    }
    console.log(msg);
    process.exit(0);
  }

  if (!pgConfig.valid) {
    const msg = `[pgvector-verify] INVALID_FORMAT — ${pgConfig.reason || 'PostgreSQL connection string is invalid'} (source=${pgConfig.sourceVar}).`;
    console.error(msg);
    process.exit(1);
  }

  if (!hasPsql()) {
    const msg = `[pgvector-verify] MISSING_CLI — psql CLI is not installed in this environment (source=${pgConfig.sourceVar}).`;
    if (requireLive) {
      console.error(`${msg} (--require-live set)`);
      process.exit(1);
    }
    console.log(msg);
    process.exit(0);
  }

  console.log(
    `[pgvector-verify] Using ${pgConfig.sourceVar} (sslRecommended=${pgConfig.sslRecommended}, explicitSslMode=${pgConfig.explicitSslMode}).`
  );

  console.log('[pgvector-verify] 1/5 Ensuring pgvector extension and Supabase auth stub (if standalone Postgres)...');
  runPsqlSql(
    `
    CREATE EXTENSION IF NOT EXISTS vector;
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'auth') THEN
        CREATE SCHEMA auth;
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $fn$
          SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
        $fn$;
      END IF;
    END $$;
    `,
    'bootstrap-extensions'
  );

  console.log('[pgvector-verify] 2/5 Running 001 + 002 migrations (fresh pass)...');
  runPsqlFile('supabase/migrations/001_omniagent_core_tables.sql');
  runPsqlFile('supabase/migrations/002_pgvector_hnsw_hybrid.sql');

  console.log('[pgvector-verify] 3/5 Re-running 001 + 002 migrations (idempotent upgrade pass)...');
  runPsqlFile('supabase/migrations/001_omniagent_core_tables.sql');
  runPsqlFile('supabase/migrations/002_pgvector_hnsw_hybrid.sql');

  console.log('[pgvector-verify] 4/5 Checking schema columns, FORCE RLS, and HNSW index...');
  const cols = runPsqlSql(
    `SELECT string_agg(column_name, ',' ORDER BY column_name)
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'vector_memories';`,
    'check-columns'
  );
  for (const requiredCol of ['uid', 'collection_name', 'session_id', 'text', 'embedding_vec', 'embedding_model', 'embedding_dimensions']) {
    if (!cols.split(',').includes(requiredCol)) {
      throw new Error(`Missing required column on public.vector_memories: ${requiredCol} (got: ${cols})`);
    }
  }

  const forceRls = runPsqlSql(
    `SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname IN ('vector_memories', 'runtime_store') AND c.relforcerowsecurity = true;`,
    'check-force-rls'
  );
  if (forceRls !== '2') {
    throw new Error(`Expected FORCE ROW LEVEL SECURITY on both vector_memories and runtime_store, got count=${forceRls}`);
  }

  const hnswIndex = runPsqlSql(
    `SELECT count(*) FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'vector_memories' AND indexdef ILIKE '%USING hnsw%';`,
    'check-hnsw-index'
  );
  if (Number(hnswIndex) < 1) {
    throw new Error('Expected at least 1 HNSW index on public.vector_memories.');
  }

  console.log('[pgvector-verify] 5/5 Verifying insert, RPC similarity search, RLS isolation, and cleanup...');
  const userA = '00000000-0000-4000-8000-00000000000a';
  const userB = '00000000-0000-4000-8000-00000000000b';
  const testCollection = 'verify_live_pgvector_ci';
  const vec1024 = `[${Array.from({ length: 1024 }, (_, i) => (i === 0 ? '1' : '0')).join(',')}]`;

  runPsqlSql(
    `
    DELETE FROM public.vector_memories WHERE collection_name = '${testCollection}';
    INSERT INTO public.vector_memories (uid, collection_name, session_id, text, embedding_vec, embedding_model, embedding_dimensions)
    VALUES ('${userA}', '${testCollection}', 'sess-ci-a', 'pgvector live verification sentinel', '${vec1024}'::vector, 'test-1024', 1024);
    `,
    'insert-test-row'
  );

  const userACount = runPsqlSql(
    `
    BEGIN;
    SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claim.sub', '${userA}', true);
    SELECT count(*) FROM public.match_vector_memories('${vec1024}'::vector, '${userA}', 5, 0.1, '${testCollection}', NULL);
    COMMIT;
    `,
    'search-user-a'
  )
    .split('\n')
    .filter((l) => /^\d+$/.test(l))
    .pop();

  const userBCount = runPsqlSql(
    `
    BEGIN;
    SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claim.sub', '${userB}', true);
    SELECT count(*) FROM public.vector_memories WHERE collection_name = '${testCollection}';
    COMMIT;
    `,
    'isolation-user-b'
  )
    .split('\n')
    .filter((l) => /^\d+$/.test(l))
    .pop();

  runPsqlSql(
    `DELETE FROM public.vector_memories WHERE collection_name = '${testCollection}';`,
    'cleanup-test-row'
  );

  if (userACount !== '1') {
    throw new Error(`Expected User A similarity search to return 1 row, got ${userACount}`);
  }
  if (userBCount !== '0') {
    throw new Error(`RLS ISOLATION FAILURE: User B saw ${userBCount} row(s) belonging to User A!`);
  }

  console.log('[pgvector-verify] PASS:', JSON.stringify({
    ok: true,
    migrations: ['001_omniagent_core_tables.sql', '002_pgvector_hnsw_hybrid.sql'],
    idempotentRerun: true,
    forceRlsTables: 2,
    hnswIndexes: Number(hnswIndex),
    userASearchRows: Number(userACount),
    userBIsolationRows: Number(userBCount),
  }));
}

main().catch((err) => {
  console.error(redactConnectionSecrets(err?.message || err));
  process.exit(1);
});
