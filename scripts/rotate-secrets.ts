/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-Downtime Secret Rotation Utility (`npm run ops:rotate-secrets`)
 * Re-encrypts persisted AES-256-GCM credential records from `SETTINGS_ENCRYPTION_SECRET_PREVIOUS`
 * to the active `SETTINGS_ENCRYPTION_SECRET` after verifying config strength.
 */

import dotenv from 'dotenv';
import {
  rotateLocalSettingsFileKeys,
  validateProviderSettingsEncryptionConfig,
} from '../src/lib/userProviderSettingsStore.ts';

dotenv.config();

function main() {
  const status = validateProviderSettingsEncryptionConfig();
  if (!status.configured) {
    console.error('[RotateSecrets] Failed:', status.error || 'Encryption secret not configured');
    process.exit(1);
  }

  const targetPath = process.argv[2]?.trim() || undefined;
  const summary = rotateLocalSettingsFileKeys(targetPath);
  console.log(JSON.stringify({ ok: summary.failed === 0, ...summary }, null, 2));
  if (summary.failed > 0) {
    process.exit(2);
  }
}

main();
