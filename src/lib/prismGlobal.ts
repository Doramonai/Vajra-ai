/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Ensures Prism is imported and bound to globalThis/window before any
 * prismjs language grammar component modules execute in ESM bundles.
 */

import Prism from 'prismjs';

type GlobalWithPrism = typeof globalThis & { Prism?: typeof Prism };
type WindowWithPrism = Window & { Prism?: typeof Prism };

(globalThis as GlobalWithPrism).Prism = Prism;

if (typeof window !== 'undefined') {
  (window as WindowWithPrism).Prism = Prism;
}

export default Prism;
