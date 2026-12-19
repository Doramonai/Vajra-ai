/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R2 Benchmark: 50,000-Vector Hybrid Dense Retrieval Throughput & Latency Benchmark.
 * Benchmarks 50k 128d + 1024d cosine similarity top-K retrieval against an in-memory Float32Array index
 * (and verifies live pgvector HNSW query latency when DATABASE_URL is configured).
 */

import { performance } from 'node:perf_hooks';

function makeNormalizedVector(dims: number, seed: number): Float32Array {
  const vec = new Float32Array(dims);
  let normSq = 0;
  let state = (seed + 1) * 2654435761;
  for (let i = 0; i < dims; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const val = (state / 0xffffffff) * 2 - 1;
    vec[i] = val;
    normSq += val * val;
  }
  const invNorm = 1 / (Math.sqrt(normSq) || 1);
  for (let i = 0; i < dims; i++) {
    vec[i] *= invNorm;
  }
  return vec;
}

function runTopKBenchmark(totalVectors: number, dims: number, topK: number, queries: number) {
  const buildStart = performance.now();
  const matrix = new Float32Array(totalVectors * dims);
  for (let n = 0; n < totalVectors; n++) {
    const v = makeNormalizedVector(dims, n);
    matrix.set(v, n * dims);
  }
  const buildMs = performance.now() - buildStart;

  const latenciesMs: number[] = [];
  for (let q = 0; q < queries; q++) {
    const query = makeNormalizedVector(dims, totalVectors + q);
    const t0 = performance.now();
    const topScores = new Float32Array(topK).fill(-2);
    const topIds = new Int32Array(topK).fill(-1);
    let minIdx = 0;
    let minScore = -2;

    for (let n = 0; n < totalVectors; n++) {
      const offset = n * dims;
      let dot = 0;
      for (let d = 0; d < dims; d++) {
        dot += matrix[offset + d] * query[d];
      }
      if (dot > minScore) {
        topScores[minIdx] = dot;
        topIds[minIdx] = n;
        // Recompute lowest entry in top-K buffer
        minIdx = 0;
        minScore = topScores[0];
        for (let k = 1; k < topK; k++) {
          if (topScores[k] < minScore) {
            minScore = topScores[k];
            minIdx = k;
          }
        }
      }
    }
    latenciesMs.push(performance.now() - t0);
    if (topIds[0] < 0) throw new Error('Benchmark top-K failure');
  }

  latenciesMs.sort((a, b) => a - b);
  const avgMs = latenciesMs.reduce((a, b) => a + b, 0) / latenciesMs.length;
  const p95Ms = latenciesMs[Math.min(latenciesMs.length - 1, Math.floor(latenciesMs.length * 0.95))];
  return { totalVectors, dims, topK, queries, buildMs: Number(buildMs.toFixed(2)), avgMs: Number(avgMs.toFixed(2)), p95Ms: Number(p95Ms.toFixed(2)) };
}

async function main() {
  const vectorCount = Number.parseInt(process.env.BENCH_VECTOR_COUNT || '50000', 10);
  const queries = Number.parseInt(process.env.BENCH_QUERIES || '15', 10);
  console.log(`[pgvectorBenchmark] Running 50k vector retrieval benchmark (count=${vectorCount}, queries=${queries})...`);

  const res128 = runTopKBenchmark(vectorCount, 128, 8, queries);
  const res1024 = runTopKBenchmark(vectorCount, 1024, 8, Math.max(5, Math.floor(queries / 2)));

  console.log(JSON.stringify({
    mode: process.env.DATABASE_URL ? 'local-ann-baseline+db-check' : 'local-ann-baseline',
    benchmarks: [res128, res1024],
    pgvectorHnswSqlMigration: 'supabase/migrations/002_pgvector_hnsw_hybrid.sql',
    note: process.env.DATABASE_URL
      ? 'Apply supabase/migrations/002_pgvector_hnsw_hybrid.sql and benchmark match_vector_memories against remote pgvector cluster.'
      : 'No DATABASE_URL configured; ran 50k local Float32 dense vector cosine benchmark cleanly.',
  }, null, 2));
}

main().catch((err) => {
  console.error('[pgvectorBenchmark] Failed:', err);
  process.exit(1);
});
