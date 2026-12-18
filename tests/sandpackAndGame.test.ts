import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSandpackFilesKey } from '../src/components/SandpackRunner.tsx';
import {
  validateGameOrAppProject,
  shouldContinueAutoRepair,
  MAX_AUTO_REPAIR_PASSES,
} from '../src/lib/gameQualityValidator.ts';
import {
  computeReciprocalRankFusion,
  deduplicateByContentHash,
} from '../src/db/chromaVectorStore.ts';

test('sandpackAndGame: filesKey changes when file content or dependency version changes (same keys)', () => {
  const base = {
    canRunInSandpack: true,
    template: 'react-ts' as const,
    files: { '/App.tsx': { code: 'export default function App(){ return <div>A</div>; }' } },
    dependencies: { react: '19.0.0' },
    externalResources: [],
    detectedPackages: [],
    recommendedMode: 'sandpack' as const,
  };
  const keyBase = computeSandpackFilesKey(base);
  const keyContentChanged = computeSandpackFilesKey({
    ...base,
    files: { '/App.tsx': { code: 'export default function App(){ return <div>B</div>; }' } },
  });
  const keyDepChanged = computeSandpackFilesKey({
    ...base,
    dependencies: { react: '19.1.0' },
  });

  assert.notEqual(keyBase, keyContentChanged);
  assert.notEqual(keyBase, keyDepChanged);
  assert.notEqual(keyContentChanged, keyDepChanged);
});

test('sandpackAndGame: gameQualityValidator catches missing imports, unbalanced braces, missing entry point, and TODO stubs', () => {
  const result = validateGameOrAppProject(
    [
      {
        path: 'src/helper.ts',
        content: `import { nope } from './missingModule';\nexport function broken() {\n  // TODO: implement\n  return nope(1);\n`,
      },
    ],
    { target: 'game_3d', strictImports: true }
  );

  assert.equal(result.valid, false);
  const codes = new Set(result.errors.map((e) => e.code));
  assert.equal(codes.has('MISSING_ENTRY'), true);
  assert.equal(codes.has('MISSING_IMPORT'), true);
  assert.equal(codes.has('UNBALANCED_BRACES'), true);
  assert.equal(codes.has('TRUNCATED_STUB'), true);
});

test('sandpackAndGame: auto-repair loop strictly stops at max 2 passes', () => {
  assert.equal(MAX_AUTO_REPAIR_PASSES, 2);
  assert.equal(shouldContinueAutoRepair(0), true);
  assert.equal(shouldContinueAutoRepair(1), true);
  assert.equal(shouldContinueAutoRepair(2), false);
  assert.equal(shouldContinueAutoRepair(2, 5), false);
});

test('sandpackAndGame: Hybrid RAG RRF fusion and content-hash deduplication work cleanly', () => {
  const fused = computeReciprocalRankFusion(
    [{ id: 'a' }, { id: 'b' }],
    [{ id: 'b' }, { id: 'c' }]
  );
  assert.equal(fused[0].item.id, 'b');
  const deduped = deduplicateByContentHash([
    { text: 'Hello   World' },
    { text: 'hello world' },
    { text: 'Different chunk' },
  ]);
  assert.equal(deduped.length, 2);
});
