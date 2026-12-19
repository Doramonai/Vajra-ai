import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';
import { createRequire } from 'node:module';
import { stripTypeScriptTypes } from 'node:module';
import * as esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const espree = require('espree');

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

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'coverage/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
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
    // esbuild lowers TS `enum` inside .tsx files to `var` during JSX compilation
    files: ['src/**/*.tsx'],
    rules: {
      'no-var': 'off',
    },
  },
];
