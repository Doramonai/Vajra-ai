#!/usr/bin/env node
/**
 * ESLint baseline ratchet runner (Group B3).
 *
 * Keeps existing violations from react-hooks / security rules recorded in
 * `.eslint-baseline.json` while failing `npm run lint` whenever ANY new
 * violation (or increased count for a file+rule) is introduced.
 *
 * Usage:
 *   node scripts/eslint-baseline.mjs            # verify against baseline
 *   node scripts/eslint-baseline.mjs --update   # regenerate baseline
 */
import { ESLint } from 'eslint';
import fs from 'node:fs';
import path from 'node:path';

const BASELINE_PATH = path.resolve(process.cwd(), '.eslint-baseline.json');
const UPDATE_MODE = process.argv.includes('--update');

function toRelPath(absPath) {
  return path.relative(process.cwd(), absPath).replace(/\\/g, '/');
}

function buildCounts(results) {
  const counts = {};
  const details = [];
  let totalErrors = 0;

  for (const res of results) {
    const rel = toRelPath(res.filePath);
    for (const msg of res.messages) {
      if (msg.severity !== 2) continue;
      totalErrors += 1;
      const ruleId = msg.ruleId || (msg.fatal ? '__fatal__' : '__unknown__');
      const key = `${rel}::${ruleId}`;
      counts[key] = (counts[key] || 0) + 1;
      details.push({
        file: rel,
        line: msg.line || 0,
        column: msg.column || 0,
        ruleId,
        message: msg.message,
        key,
      });
    }
  }

  const sortedCounts = Object.fromEntries(
    Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))
  );
  return { sortedCounts, details, totalErrors };
}

function summarizeByRule(counts) {
  const byRule = {};
  for (const [key, count] of Object.entries(counts)) {
    const rule = key.slice(key.indexOf('::') + 2);
    byRule[rule] = (byRule[rule] || 0) + count;
  }
  return Object.fromEntries(
    Object.entries(byRule).sort(([, a], [, b]) => b - a)
  );
}

async function main() {
  const eslint = new ESLint();
  const results = await eslint.lintFiles(['.']);
  const { sortedCounts, details, totalErrors } = buildCounts(results);
  const byRule = summarizeByRule(sortedCounts);

  if (UPDATE_MODE) {
    const payload = {
      generatedAt: new Date().toISOString(),
      totalErrors,
      byRule,
      counts: sortedCounts,
    };
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    console.log(
      `[eslint-baseline] Wrote ${BASELINE_PATH} (${totalErrors} baselined errors across ${Object.keys(sortedCounts).length} file+rule keys)`
    );
    console.log('[eslint-baseline] Breakdown by rule:', byRule);
    return;
  }

  if (!fs.existsSync(BASELINE_PATH)) {
    console.error(`[eslint-baseline] Missing ${BASELINE_PATH}. Run "npm run lint:baseline" first.`);
    process.exit(1);
  }

  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const baselineCounts = baseline.counts || {};

  const regressions = [];
  let improvedCount = 0;

  for (const [key, current] of Object.entries(sortedCounts)) {
    const allowed = baselineCounts[key] || 0;
    if (current > allowed) {
      const sample = details.filter((d) => d.key === key).slice(0, 5);
      regressions.push({ key, allowed, current, delta: current - allowed, sample });
    }
  }

  for (const [key, allowed] of Object.entries(baselineCounts)) {
    const current = sortedCounts[key] || 0;
    if (current < allowed) {
      improvedCount += allowed - current;
    }
  }

  if (regressions.length > 0) {
    const newTotal = regressions.reduce((acc, r) => acc + r.delta, 0);
    console.error(`[eslint-baseline] FAILED: ${newTotal} new ESLint violation(s) above baseline:`);
    for (const reg of regressions) {
      console.error(`  ${reg.key}: ${reg.current} (baseline ${reg.allowed}, +${reg.delta})`);
      for (const s of reg.sample) {
        console.error(`    ${s.file}:${s.line}:${s.column} [${s.ruleId}] ${s.message}`);
      }
    }
    process.exit(1);
  }

  console.log(
    `[eslint-baseline] OK: ${totalErrors} error(s) within baseline (${baseline.totalErrors ?? 0})${improvedCount > 0 ? ` — ${improvedCount} fixed since baseline!` : ''}`
  );
}

main().catch((err) => {
  console.error('[eslint-baseline] Fatal error:', err);
  process.exit(1);
});
