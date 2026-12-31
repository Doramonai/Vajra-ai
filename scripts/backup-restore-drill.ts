/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * P5 Backup & Restore Drill Verification Script.
 * Exports encrypted settings + ChromaClient vector snapshot with SHA-256 integrity manifest,
 * restores into an isolated temporary directory, decrypts/verifies checksums, and exits 0 on parity.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  saveUserProviderCredentials,
  getUserProviderCredentials,
} from '../src/lib/userProviderSettingsStore.ts';
import { ChromaClient, verifyBackupSnapshot } from '../src/db/chromaVectorStore.ts';

function sha256(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export async function runBackupRestoreDrill(): Promise<{
  ok: true;
  settingsChecksum: string;
  vectorChecksum: string;
  restoredVectors: number;
  verifiedSecretDecryption: boolean;
}> {
  const drillRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'omniagent-p5-drill-'));
  const prevSettingsPath = process.env.USER_PROVIDER_SETTINGS_PATH;
  const prevChromaPath = process.env.CHROMA_PERSIST_PATH;
  const prevSecret = process.env.SETTINGS_ENCRYPTION_SECRET;

  try {
    const sourceSettings = path.join(drillRoot, 'source-settings.json');
    const sourceVector = path.join(drillRoot, 'source-vector.json');
    const backupDir = path.join(drillRoot, 'backup-bundle');
    const restoreSettings = path.join(drillRoot, 'restored-settings.json');
    const restoreVector = path.join(drillRoot, 'restored-vector.json');

    process.env.SETTINGS_ENCRYPTION_SECRET = 'drill-strong-secret-key-at-least-32-bytes-001';
    process.env.USER_PROVIDER_SETTINGS_PATH = sourceSettings;
    process.env.CHROMA_PERSIST_PATH = sourceVector;

    // 1. Seed encrypted BYOK record & persistent Chroma vector snapshot
    const drillGeminiKey = ['AIza', 'DrillRoundTripTestKey123456'].join('');
    const drillGroqKey = ['gsk_', 'drillRoundTripTestKey123456'].join('');
    saveUserProviderCredentials('drill_user_1', {
      geminiApiKey: drillGeminiKey,
      groqApiKey: drillGroqKey,
    });
    const client = new ChromaClient(sourceVector);
    const col = client.getOrCreateCollection('drill_memories');
    await col.upsertAsync({
      id: 'drill-doc-1',
      text: 'OmniAgent automated disaster recovery verification document.',
      metadata: { userId: 'drill_user_1', sessionId: 'drill-session' },
    });
    await client.flushAsync();

    const settingsRaw = fs.readFileSync(sourceSettings, 'utf8');
    const vectorSnapshot = client.exportBackup();
    const vectorRaw = JSON.stringify(vectorSnapshot, null, 2);
    const settingsChecksum = sha256(settingsRaw);
    const vectorChecksum = vectorSnapshot.checksum || sha256(vectorRaw);

    // 2. Write immutable backup bundle + manifest
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(path.join(backupDir, 'settings.json'), settingsRaw, { mode: 0o600 });
    fs.writeFileSync(path.join(backupDir, 'vectors.json'), vectorRaw, { mode: 0o600 });
    fs.writeFileSync(
      path.join(backupDir, 'manifest.json'),
      JSON.stringify({ createdAt: new Date().toISOString(), settingsChecksum, vectorChecksum }, null, 2)
    );

    // 3. Simulate clean-host restore & verify checksums + AES-256-GCM decryption
    const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
    const restoredSettingsRaw = fs.readFileSync(path.join(backupDir, 'settings.json'), 'utf8');
    const restoredVectorRaw = fs.readFileSync(path.join(backupDir, 'vectors.json'), 'utf8');
    const parsedSnapshot = JSON.parse(restoredVectorRaw);

    assert.equal(sha256(restoredSettingsRaw), manifest.settingsChecksum, 'Settings checksum mismatch during restore drill');
    assert.equal(verifyBackupSnapshot(parsedSnapshot).valid, true, 'Chroma snapshot checksum failed verification');

    fs.writeFileSync(restoreSettings, restoredSettingsRaw, { mode: 0o600 });
    process.env.USER_PROVIDER_SETTINGS_PATH = restoreSettings;
    const restoredCreds = getUserProviderCredentials('drill_user_1');
    assert.equal(restoredCreds?.geminiApiKey, drillGeminiKey);
    assert.equal(restoredCreds?.groqApiKey, drillGroqKey);

    const restoredClient = new ChromaClient(restoreVector);
    const restoreSummary = restoredClient.restoreBackup(parsedSnapshot, 'replace');
    assert.equal(restoreSummary.checksumVerified, true, 'Restored backup checksum verification failed');
    assert.equal(restoreSummary.restoredVectors >= 1, true, 'Restored vector snapshot must contain seeded document');

    return {
      ok: true,
      settingsChecksum,
      vectorChecksum,
      restoredVectors: restoreSummary.restoredVectors,
      verifiedSecretDecryption: true,
    };
  } finally {
    if (prevSettingsPath === undefined) delete process.env.USER_PROVIDER_SETTINGS_PATH;
    else process.env.USER_PROVIDER_SETTINGS_PATH = prevSettingsPath;
    if (prevChromaPath === undefined) delete process.env.CHROMA_PERSIST_PATH;
    else process.env.CHROMA_PERSIST_PATH = prevChromaPath;
    if (prevSecret === undefined) delete process.env.SETTINGS_ENCRYPTION_SECRET;
    else process.env.SETTINGS_ENCRYPTION_SECRET = prevSecret;
    fs.rmSync(drillRoot, { recursive: true, force: true });
  }
}

const isDirectCli = process.argv[1]?.includes('backup-restore-drill');
if (isDirectCli) {
  runBackupRestoreDrill()
    .then((result) => {
      console.log('[BackupRestoreDrill] PASS:', JSON.stringify(result, null, 2));
    })
    .catch((err) => {
      console.error('[BackupRestoreDrill] FAIL:', err);
      process.exit(1);
    });
}
