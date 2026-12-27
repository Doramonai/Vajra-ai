/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { DevLabBuildTarget, DevLabFile } from '../types';

export type ExecutionRuntimeMode = 'sandpack' | 'html5';
export type SandpackTemplateKind = 'react-ts' | 'react' | 'vanilla-ts' | 'vanilla' | 'static';

export interface SandpackConfigResult {
  template: SandpackTemplateKind;
  files: Record<string, { code: string; active?: boolean }>;
  dependencies: Record<string, string>;
  externalResources: string[];
  detectedPackages: string[];
  canRunInSandpack: boolean;
  recommendedMode: ExecutionRuntimeMode;
}

const KNOWN_NPM_VERSIONS: Record<string, string> = {
  'lucide-react': '^0.475.0',
  phaser: '^3.87.0',
  three: '^0.170.0',
  '@types/three': '^0.170.0',
  'canvas-confetti': '^1.9.3',
  '@types/canvas-confetti': '^1.9.0',
  recharts: '^2.15.0',
  'framer-motion': '^11.15.0',
  motion: '^12.0.0',
  'chart.js': '^4.4.4',
  'react-chartjs-2': '^5.3.0',
  d3: '^7.9.0',
  gsap: '^3.12.5',
  zustand: '^5.0.0',
  clsx: '^2.1.1',
  'tailwind-merge': '^2.6.0',
  axios: '^1.7.9',
  '@react-three/fiber': '^8.17.10',
  '@react-three/drei': '^9.120.4',
  'three-stdlib': '^2.34.0',
  'matter-js': '^0.20.0',
  '@types/matter-js': '^0.19.6',
  konva: '^9.3.18',
  'react-konva': '^18.2.10',
  zod: '^3.24.2',
  'date-fns': '^4.1.0',
  katex: '^0.16.11',
  marked: '^15.0.6',
  'highlight.js': '^11.11.1',
  roughjs: '^4.6.6',
};

const SERVER_ONLY_PACKAGES = new Set([
  'express',
  'cors',
  'helmet',
  'hpp',
  'pino',
  'pino-http',
  'compression',
  'dotenv',
  'firebase-admin',
  'rate-limiter-flexible',
  'opossum',
  '@arcjet/node',
  'socket.io',
  'ws',
  'tsx',
]);

const SANDPACK_TRIGGER_PACKAGES = new Set([
  'lucide-react',
  'phaser',
  'three',
  'canvas-confetti',
  'recharts',
  'framer-motion',
  'motion',
  'react-chartjs-2',
  'chart.js',
  'd3',
  'gsap',
  'zustand',
  'clsx',
  'tailwind-merge',
]);

function normalizePackageName(specifier: string): string | null {
  const clean = (specifier || '').trim();
  if (
    !clean ||
    clean.startsWith('.') ||
    clean.startsWith('/') ||
    clean.startsWith('http://') ||
    clean.startsWith('https://') ||
    clean.startsWith('node:') ||
    clean.startsWith('data:') ||
    clean.startsWith('blob:')
  ) {
    return null;
  }
  if (clean.startsWith('@')) {
    const parts = clean.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : clean;
  }
  return clean.split('/')[0] || null;
}

export function extractNpmPackagesFromCode(source: string): string[] {
  const found = new Set<string>();
  const text = source || '';
  const importRegex = /(?:from\s+|import\s*\(|require\s*\()\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = importRegex.exec(text)) !== null) {
    const pkg = normalizePackageName(m[1] || m[2] || '');
    if (!pkg || pkg === 'react' || pkg === 'react-dom' || SERVER_ONLY_PACKAGES.has(pkg)) continue;
    if (/^[a-z0-9@][a-z0-9._/-]*$/i.test(pkg)) {
      found.add(pkg);
    }
  }
  return Array.from(found);
}

function isServerOnlyFile(path: string, content: string): boolean {
  const lower = path.toLowerCase();
  if (
    lower.endsWith('server.ts') ||
    lower.endsWith('server.js') ||
    lower.endsWith('vite.config.ts') ||
    lower.endsWith('vite.config.js') ||
    lower.endsWith('readme.md') ||
    lower.endsWith('.gradle') ||
    lower.endsWith('.xml') ||
    lower.endsWith('.kt') ||
    lower.endsWith('.java')
  ) {
    return true;
  }
  if (
    /\b(?:require\s*\(\s*['"]express['"]|from\s+['"](?:express|node:|fs|path|http)['"]|app\.listen\s*\()/i.test(
      content || ''
    )
  ) {
    return true;
  }
  return false;
}

function looksLikeReactCode(code: string): boolean {
  const text = code || '';
  return (
    /\bfrom\s+['"]react['"]|\bReact\.createElement\b|\bexport\s+default\s+function\b|\buseState\s*\(|\buseEffect\s*\(/i.test(
      text
    ) && /<[A-Za-z][A-Za-z0-9.]*[\s/>]/.test(text)
  );
}

function looksLikeTypeScriptCode(code: string, pathOrLang?: string): boolean {
  const hint = (pathOrLang || '').toLowerCase();
  if (hint.endsWith('.ts') || hint.endsWith('.tsx') || hint === 'ts' || hint === 'tsx' || hint === 'typescript') {
    return true;
  }
  return /\binterface\s+[A-Z][\w]*|\btype\s+[A-Z][\w]*\s*=|:\s*(?:string|number|boolean|React\.FC|JSX\.Element)\b|<\w+\s*,?\s*\w*>\s*\(/.test(
    code || ''
  );
}

function looksLikeStandaloneHtml(code: string, pathOrLang?: string): boolean {
  const trimmed = (code || '').trim();
  const hint = (pathOrLang || '').toLowerCase();
  if (hint === 'html' || hint.endsWith('.html')) return true;
  return /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed) || (trimmed.startsWith('<') && /<(?:div|canvas|svg|script|style)\b/i.test(trimmed));
}

function looksLikeNonJsLanguage(code: string, codeLanguage?: string): boolean {
  const lang = (codeLanguage || '').toLowerCase().trim();
  if (['python', 'py', 'sql', 'bash', 'sh', 'shell', 'json', 'yaml', 'yml', 'markdown', 'md', 'java', 'kotlin', 'cpp', 'c', 'rust', 'go', 'php'].includes(lang)) {
    return true;
  }
  const trimmed = (code || '').trim();
  if (!lang && (/^def\s+\w+\(|^import\s+(?:numpy|pandas|os|sys|math)\b|^print\(/m.test(trimmed) || /^SELECT\s+.+\s+FROM\s+/im.test(trimmed))) {
    return true;
  }
  return false;
}

export function buildSandpackConfigFromFiles(
  rawFiles: DevLabFile[],
  options: { target?: DevLabBuildTarget; codeLanguage?: string } = {}
): SandpackConfigResult {
  const clientFiles = (rawFiles || []).filter((f) => f && f.path && !isServerOnlyFile(f.path, f.content));
  const pkgJsonFile = clientFiles.find((f) => f.path.toLowerCase().endsWith('package.json'));

  const pkgDependencies: Record<string, string> = {};
  if (pkgJsonFile) {
    try {
      const parsedPkg = JSON.parse(pkgJsonFile.content);
      if (parsedPkg && typeof parsedPkg.dependencies === 'object' && parsedPkg.dependencies) {
        for (const [k, v] of Object.entries(parsedPkg.dependencies)) {
          if (k !== 'react' && k !== 'react-dom' && !SERVER_ONLY_PACKAGES.has(k) && typeof v === 'string') {
            pkgDependencies[k] = v;
          }
        }
      }
    } catch {
      // ignore malformed package.json
    }
  }

  const allClientSource = clientFiles.map((f) => f.content || '').join('\n');
  const detectedPackages = Array.from(
    new Set([...Object.keys(pkgDependencies), ...extractNpmPackagesFromCode(allClientSource)])
  );

  const dependencies: Record<string, string> = { ...pkgDependencies };
  for (const pkg of detectedPackages) {
    if (!dependencies[pkg]) {
      dependencies[pkg] = KNOWN_NPM_VERSIONS[pkg] || 'latest';
    }
    if (pkg === 'three' && !dependencies['@types/three']) {
      dependencies['@types/three'] = KNOWN_NPM_VERSIONS['@types/three'];
    }
  }

  const hasReactFiles = clientFiles.some(
    (f) => /\.(?:tsx|jsx)$/i.test(f.path) || (!looksLikeStandaloneHtml(f.content, f.path) && looksLikeReactCode(f.content))
  );
  const hasTsFiles = clientFiles.some(
    (f) => /\.(?:ts|tsx)$/i.test(f.path) || looksLikeTypeScriptCode(f.content, f.language)
  );
  const hasHtmlEntry = clientFiles.some((f) => f.path.toLowerCase().endsWith('.html'));
  const hasJsModuleEntry = clientFiles.some((f) => /\.(?:js|ts)$/i.test(f.path));
  const hasSandpackTriggerPkg = detectedPackages.some((pkg) => SANDPACK_TRIGGER_PACKAGES.has(pkg));

  const singleFile = clientFiles.length === 1 ? clientFiles[0] : null;
  const nonJsSingle = Boolean(singleFile && looksLikeNonJsLanguage(singleFile.content, options.codeLanguage || singleFile.language));

  if (nonJsSingle) {
    return {
      template: 'vanilla',
      files: {},
      dependencies: {},
      externalResources: [],
      detectedPackages: [],
      canRunInSandpack: false,
      recommendedMode: 'html5',
    };
  }

  let template: SandpackTemplateKind = 'vanilla';
  if (hasReactFiles) {
    template = hasTsFiles ? 'react-ts' : 'react';
  } else if (hasTsFiles) {
    template = 'vanilla-ts';
  } else if (hasJsModuleEntry || hasSandpackTriggerPkg) {
    template = 'vanilla';
  } else if (hasHtmlEntry) {
    template = 'static';
  }

  const sandpackFiles: Record<string, { code: string; active?: boolean }> = {};
  const cssFiles = clientFiles.filter((f) => f.path.toLowerCase().endsWith('.css'));

  for (const f of clientFiles) {
    if (f.path.toLowerCase().endsWith('package.json') || f.path.toLowerCase().endsWith('tsconfig.json')) {
      continue;
    }
    let mappedPath = f.path.startsWith('/') ? f.path : `/${f.path}`;
    if (template === 'react-ts' || template === 'react') {
      if (/^\/(?:src\/)?App\.(?:tsx|jsx|ts|js)$/i.test(mappedPath)) {
        mappedPath = template === 'react-ts' ? '/App.tsx' : '/App.js';
      } else if (mappedPath.startsWith('/src/')) {
        mappedPath = `/${mappedPath.slice(5)}`;
      }
      if (/^\/styles?\.css$/i.test(mappedPath)) {
        mappedPath = '/styles.css';
      }
      if (/^\/index\.html$/i.test(mappedPath) && !hasReactFiles) {
        mappedPath = '/public/index.html';
      } else if (/^\/index\.html$/i.test(mappedPath)) {
        // Let Sandpack React template keep its working /public/index.html unless custom HTML needed
        continue;
      }
    } else if (template === 'vanilla-ts' || template === 'vanilla') {
      if (mappedPath.startsWith('/src/')) {
        mappedPath = `/${mappedPath.slice(5)}`;
      }
      if (/^\/(?:app|main|script)\.(?:ts|js)$/i.test(mappedPath) && !clientFiles.some((x) => /(?:^|\/)index\.(?:ts|js)$/i.test(x.path))) {
        mappedPath = template === 'vanilla-ts' ? '/index.ts' : '/index.js';
      }
    }

    sandpackFiles[mappedPath] = { code: f.content };
  }

  const pickReactFallbackEntry = () => {
    const candidates = clientFiles.filter(
      (f) => !f.path.endsWith('.html') && !f.path.endsWith('.css') && !f.path.toLowerCase().endsWith('package.json')
    );
    return (
      candidates.find((f) => /\.(?:tsx|jsx)$/i.test(f.path) && /export\s+default\b/.test(f.content || '')) ||
      candidates.find((f) => looksLikeReactCode(f.content || '')) ||
      candidates.find((f) => /\.(?:tsx|jsx)$/i.test(f.path)) ||
      candidates[0]
    );
  };

  if (template === 'react-ts' && !sandpackFiles['/App.tsx']) {
    const entry = pickReactFallbackEntry();
    if (entry?.content) {
      sandpackFiles['/App.tsx'] = { code: entry.content, active: true };
    }
  } else if (template === 'react' && !sandpackFiles['/App.js']) {
    const entry = pickReactFallbackEntry();
    if (entry?.content) {
      sandpackFiles['/App.js'] = { code: entry.content, active: true };
    }
  } else if ((template === 'vanilla' || template === 'vanilla-ts') && !sandpackFiles['/index.js'] && !sandpackFiles['/index.ts']) {
    const firstJs = clientFiles.find((f) => /\.(?:js|ts)$/i.test(f.path));
    if (firstJs) {
      sandpackFiles[template === 'vanilla-ts' ? '/index.ts' : '/index.js'] = { code: firstJs.content, active: true };
    }
  }

  if ((template === 'react-ts' || template === 'react') && cssFiles.length > 0 && !sandpackFiles['/styles.css']) {
    sandpackFiles['/styles.css'] = { code: cssFiles.map((c) => c.content).join('\n\n') };
  }

  const hasValidFiles = Object.keys(sandpackFiles).length > 0;
  const isSlidesOrExplicitHtmlOnly =
    options.target === 'slides' ||
    (hasHtmlEntry &&
      !hasReactFiles &&
      !hasSandpackTriggerPkg &&
      !clientFiles.some((f) => /\.(?:tsx|jsx|ts)$/i.test(f.path)));

  const recommendedMode: ExecutionRuntimeMode =
    hasValidFiles &&
    !isSlidesOrExplicitHtmlOnly &&
    (hasReactFiles || hasSandpackTriggerPkg || (hasTsFiles && !hasHtmlEntry))
      ? 'sandpack'
      : 'html5';

  return {
    template,
    files: sandpackFiles,
    dependencies,
    externalResources: ['https://cdn.tailwindcss.com'],
    detectedPackages,
    canRunInSandpack: hasValidFiles,
    recommendedMode,
  };
}

export function buildSandpackConfigFromSnippet(
  code: string,
  codeLanguage?: string
): SandpackConfigResult {
  const trimmed = (code || '').trim();
  const lang = (codeLanguage || '').toLowerCase().trim();
  if (!trimmed || looksLikeNonJsLanguage(trimmed, lang)) {
    return {
      template: 'vanilla',
      files: {},
      dependencies: {},
      externalResources: [],
      detectedPackages: [],
      canRunInSandpack: false,
      recommendedMode: 'html5',
    };
  }

  if (looksLikeStandaloneHtml(trimmed, lang)) {
    const detected = extractNpmPackagesFromCode(trimmed);
    const dependencies: Record<string, string> = {};
    for (const pkg of detected) {
      dependencies[pkg] = KNOWN_NPM_VERSIONS[pkg] || 'latest';
    }
    return {
      template: 'static',
      files: { '/index.html': { code: trimmed, active: true } },
      dependencies,
      externalResources: ['https://cdn.tailwindcss.com'],
      detectedPackages: detected,
      canRunInSandpack: true,
      recommendedMode: 'html5',
    };
  }

  const isReact = looksLikeReactCode(trimmed) || lang === 'tsx' || lang === 'jsx' || lang === 'react';
  const isTs = looksLikeTypeScriptCode(trimmed, lang);
  const path = isReact ? (isTs ? 'App.tsx' : 'App.js') : isTs ? 'index.ts' : 'index.js';

  return buildSandpackConfigFromFiles(
    [{ path, language: lang || (isTs ? 'typescript' : 'javascript'), content: trimmed }],
    { codeLanguage: lang }
  );
}
