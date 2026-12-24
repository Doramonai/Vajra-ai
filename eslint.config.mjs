import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';
import reactHooksPlugin from 'eslint-plugin-react-hooks';
import securityPlugin from 'eslint-plugin-security';
import { createRequire } from 'node:module';
import { stripTypeScriptTypes } from 'node:module';
import * as esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const espree = require('espree');

// typescript-eslint@^8.77.0 throws at load time when TypeScript >= 7.0 is installed
// (https://github.com/typescript-eslint/typescript-eslint/issues/10940).
// Automatically activate typescript-eslint recommended rules once TS < 7 or a TS7-compatible release is present.
let tsEslintConfigs = [];
try {
  const tsPkg = require('typescript/package.json');
  const tsMajor = Number(String(tsPkg?.version || '0').split('.')[0]);
  if (tsMajor > 0 && tsMajor < 7) {
    const tseslint = require('typescript-eslint');
    tsEslintConfigs = tseslint.configs.recommended || [];
  }
} catch {
  tsEslintConfigs = [];
}

const ts7CompatibleParser = {
  meta: { name: 'omniagent-ts7-espree-parser', version: '1.0.0' },
  parseForESLint(code, options = {}) {
    const filePath = String(options.filePath || '');
    const isTsx = filePath.endsWith('.tsx');
    let jsCode = code;
    if (isTsx) {
      jsCode = esbuild.transformSync(code, {
        loader: 'tsx',
        jsx: 'automatic',
        format: 'esm',
        target: 'esnext',
      }).code;
    } else if (filePath.endsWith('.ts') || filePath.endsWith('.mts') || filePath.endsWith('.cts')) {
      try {
        jsCode = stripTypeScriptTypes(code, { mode: 'strip' });
      } catch {
        jsCode = esbuild.transformSync(code, {
          loader: 'ts',
          format: 'esm',
          target: 'esnext',
        }).code;
      }
    }

    const ast = espree.parse(jsCode, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      loc: true,
      range: true,
      tokens: true,
      comment: true,
    });
    return { ast };
  },
};

const securityRecommendedRules = Object.fromEntries(
  Object.entries(securityPlugin.configs?.recommended?.rules || {}).map(([rule, sev]) => [
    rule,
    sev === 'warn' || sev === 1 ? 'error' : sev,
  ])
);

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'coverage/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
  ...tsEslintConfigs,
  {
    files: ['src/**/*.{ts,tsx}', 'server.ts', 'scripts/**/*.ts', 'tests/**/*.ts'],
    languageOptions: {
      parser: ts7CompatibleParser,
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
    rules: {
      'no-debugger': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-var': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-loss-of-precision': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
      'no-unsafe-finally': 'error',
      'no-unsafe-negation': 'error',
      'no-constant-binary-expression': 'error',
      'no-self-compare': 'error',
    },
  },
  {
    // Group B3: Security plugin rules enforced across production code (baselined in .eslint-baseline.json)
    files: ['src/**/*.{ts,tsx}', 'server.ts', 'scripts/**/*.ts'],
    plugins: {
      security: securityPlugin,
    },
    rules: {
      ...securityRecommendedRules,
    },
  },
  {
    // Group B3: React Hooks rules enforced across React UI code (baselined in .eslint-baseline.json)
    files: ['src/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooksPlugin,
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    // esbuild lowers TS `enum` inside .tsx files to `var` during JSX compilation
    files: ['src/**/*.tsx'],
    rules: {
      'no-var': 'off',
    },
  },
];
