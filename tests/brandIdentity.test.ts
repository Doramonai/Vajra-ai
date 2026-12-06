import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BRAND_IDENTITIES,
  DEFAULT_APP_BRAND_NAME,
  resolveActiveBrandIdentity,
} from '../src/lib/brandIdentity.ts';

test('resolveActiveBrandIdentity resolves Tattva, Mitra, Vajra, and custom names accurately', () => {
  assert.equal(DEFAULT_APP_BRAND_NAME, 'तत्व AI');
  assert.equal(BRAND_IDENTITIES.length, 3);

  const tattva = resolveActiveBrandIdentity('तत्व AI');
  assert.equal(tattva.id, 'tattva');
  assert.equal(tattva.fullName, 'तत्व AI');
  assert.equal(tattva.englishName, 'Tattva AI');
  assert.equal(tattva.liveName, 'तत्व Live');

  const mitra = resolveActiveBrandIdentity('Mitra AI');
  assert.equal(mitra.id, 'mitra');
  assert.equal(mitra.fullName, 'मित्र AI');
  assert.equal(mitra.englishName, 'Mitra AI');
  assert.equal(mitra.liveName, 'मित्र Live');

  const vajra = resolveActiveBrandIdentity('वज्र AI');
  assert.equal(vajra.id, 'vajra');
  assert.equal(vajra.fullName, 'वज्र AI');
  assert.equal(vajra.englishName, 'Vajra AI');
  assert.equal(vajra.liveName, 'वज्र Live');

  const custom = resolveActiveBrandIdentity('Nova AI');
  assert.equal(custom.id, 'custom');
  assert.equal(custom.fullName, 'Nova AI');
  assert.equal(custom.shortName, 'Nova');
  assert.equal(custom.liveName, 'Nova Live');
});

test('metadata.json and package.json declare 3-identity branding consistently', () => {
  const metadataRaw = fs.readFileSync(path.resolve(process.cwd(), 'metadata.json'), 'utf8');
  const metadata = JSON.parse(metadataRaw);
  assert.equal(metadata.name, 'Tattva AI • Mitra AI • Vajra AI');
  assert.match(metadata.description, /Tattva AI, Mitra AI, Vajra AI/);
  assert.deepEqual(metadata.requestFramePermissions, ['camera', 'microphone']);
  assert.deepEqual(metadata.majorCapabilities, ['MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API']);

  const pkgRaw = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8');
  const pkg = JSON.parse(pkgRaw);
  assert.equal(pkg.name, 'tattva-mitra-vajra-ai');
});
