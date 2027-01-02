/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * OmniAgent Widget Runtime & 3D WebGL / React Sandbox Isolation Engine (Audited & Verified)
 */

export interface PrepareHtmlOptions {
  title?: string;
  enableConsoleBridge?: boolean;
  includeBlankWatchdog?: boolean;
}

/**
 * Converts a standalone React JSX/TSX snippet (from LLM chat code blocks or `src/App.tsx`)
 * into a self-contained HTML document backed by React 18 UMD + Tailwind CSS + Babel Standalone.
 */
export function buildReactStandaloneHtml(jsxSource: string, title: string = 'Interactive React App'): string {
  const safeTitle = (title || 'Interactive React App').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const transformedSource = transformBrowserJsxCode(jsxSource || '');
  const needsChartJs = /\bnew\s+Chart\s*\(|\bChart\.(?:register|defaults)\b|\bwindow\.Chart\b/.test(transformedSource);
  const needsD3 = /\bd3\./.test(transformedSource);
  const needsGsap = /\bgsap\./.test(transformedSource);
  const needsRecharts = /\bwindow\.Recharts\b|\b__getRechartsComp\b/.test(transformedSource);
  const needsConfetti = /\bconfetti\s*\(|\bwindow\.confetti\b/.test(transformedSource);
  const extraCdns = [
    needsChartJs ? '  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"></script>' : '',
    needsD3 ? '  <script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script>' : '',
    needsGsap ? '  <script src="https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js"></script>' : '',
    needsConfetti ? '  <script src="https://cdn.jsdelivr.net/npm/canvas-confetti@1.9.3/dist/confetti.browser.min.js"></script>' : '',
    needsRecharts
      ? '  <script src="https://unpkg.com/prop-types@15.8.1/prop-types.min.js"></script>\n  <script src="https://unpkg.com/recharts@2.12.7/umd/Recharts.js"></script>'
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css" />
  <script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
${extraCdns ? `${extraCdns}\n` : ''}  <style>
    html, body, #root { width: 100%; min-height: 100%; margin: 0; padding: 0; background: #0c0e14; color: #f1f5f9; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="text/babel" data-presets="react,typescript">
${transformedSource}
  </script>
</body>
</html>`;
}

/**
 * Rewrites ES module React imports & `export default` into browser-ready UMD React + auto-mount code
 * so TSX/JSX output from any AI model executes cleanly inside <script type="text/babel">.
 */
export function transformBrowserJsxCode(rawJsx: string): string {
  let src = (rawJsx || '').trim();
  const usesHooks: string[] = [];
  const shimLines: string[] = [];
  const declaredGlobals = new Set<string>();

  const parseNamedSpecifiers = (namedGroup: string): Array<{ imported: string; local: string }> =>
    namedGroup
      .split(',')
      .map((tok) => tok.trim())
      .filter(Boolean)
      .map((tok) => {
        const parts = tok.split(/\s+as\s+/i);
        const imported = (parts[0] || '').trim();
        const local = (parts[1] || parts[0] || '').trim();
        return { imported, local };
      })
      .filter((item) => /^[A-Za-z_$][\w$]*$/.test(item.imported) && /^[A-Za-z_$][\w$]*$/.test(item.local));

  const declaredIdentifiers = new Set<string>();
  const declRe = /\b(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)\b/g;
  let declMatch: RegExpExecArray | null;
  while ((declMatch = declRe.exec(src)) !== null) {
    if (declMatch[1]) declaredIdentifiers.add(declMatch[1]);
  }
  const destructuredDeclared = new Set<string>();
  const varLineRe = /\b(?:const|let|var)\s+([^;\n]+)/g;
  let varMatch: RegExpExecArray | null;
  while ((varMatch = varLineRe.exec(src)) !== null) {
    const idRe = /\b([A-Za-z_$][\w$]*)\b/g;
    let idMatch: RegExpExecArray | null;
    while ((idMatch = idRe.exec(varMatch[1])) !== null) {
      if (idMatch[1]) destructuredDeclared.add(idMatch[1]);
    }
  }
  const isDeclared = (name: string): boolean => declaredIdentifiers.has(name);

  const addShimConst = (localName: string, expr: string) => {
    if (!localName || declaredGlobals.has(localName)) return;
    if (isDeclared(localName)) return;
    declaredGlobals.add(localName);
    shimLines.push(`const ${localName} = ${expr};`);
  };

  // Helper to match single-line ES module import statements without backtracking regexes
  const stripModuleImport = (
    source: string,
    moduleMatcher: (specifier: string) => boolean,
    onMatch: (nsAlias: string | undefined, defAlias: string | undefined, named: string | undefined) => void
  ): string => {
    const lines = source.split('\n');
    const kept: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines.at(i) ?? '';
      const trimmed = line.trim();
      if (!trimmed.startsWith('import ')) {
        kept.push(line);
        continue;
      }
      // Handle multi-line `import { ... } from '...'` blocks cleanly
      let combined = line;
      let j = i;
      while (
        !combined.includes(' from ') &&
        !/^import\s+['"][^'"]+['"];?$/.test(combined.trim()) &&
        j + 1 < lines.length &&
        j - i < 20
      ) {
        j++;
        combined += '\n' + (lines.at(j) ?? '');
      }
      const flat = combined.trim();
      const sideEffectMatch = flat.match(/^import\s+['"]([^'"]+)['"];?$/);
      if (sideEffectMatch) {
        if (moduleMatcher(sideEffectMatch[1])) {
          i = j;
          continue;
        }
        kept.push(combined);
        i = j;
        continue;
      }
      const fromIdx = flat.lastIndexOf(' from ');
      if (fromIdx === -1) {
        kept.push(combined);
        i = j;
        continue;
      }
      const rawSpec = flat.slice(fromIdx + 6).trim().replace(/;$/, '');
      const specMatch = rawSpec.match(/^['"]([^'"]+)['"]$/);
      if (!specMatch || !moduleMatcher(specMatch[1])) {
        kept.push(combined);
        i = j;
        continue;
      }
      let clause = flat.slice(6, fromIdx).trim();
      if (clause.startsWith('type ')) {
        i = j;
        continue;
      }
      let nsAlias: string | undefined;
      let defAlias: string | undefined;
      let named: string | undefined;
      const braceStart = clause.indexOf('{');
      const braceEnd = clause.lastIndexOf('}');
      if (braceStart !== -1 && braceEnd > braceStart) {
        named = clause.slice(braceStart + 1, braceEnd);
        clause = clause.slice(0, braceStart).replace(/,\s*$/, '').trim();
      }
      if (clause.startsWith('* as ')) {
        nsAlias = clause.slice(5).trim();
      } else if (clause) {
        const cleanDef = clause.replace(/,\s*$/, '').trim();
        if (/^[A-Za-z_$][\w$]*$/.test(cleanDef)) {
          defAlias = cleanDef;
        }
      }
      onMatch(nsAlias, defAlias, named);
      i = j;
    }
    return kept.join('\n');
  };

  // Extract named React hook imports before stripping import statement
  src = stripModuleImport(src, (spec) => spec === 'react', (_ns, _def, named) => {
    if (named) {
      parseNamedSpecifiers(named).forEach(({ imported }) => {
        usesHooks.push(imported);
      });
    }
  });

  // Strip ReactDOM / CSS imports so Babel Standalone never compiles ESM imports to `require(...)`
  src = stripModuleImport(src, (spec) => spec === 'react-dom' || spec === 'react-dom/client', () => {});
  src = stripModuleImport(src, (spec) => spec.endsWith('.css'), () => {});

  // D3 imports -> window.d3
  src = stripModuleImport(
    src,
    (spec) => spec === 'd3' || spec.startsWith('d3/') || spec.startsWith('d3-'),
    (nsAlias, defAlias, named) => {
      const rootAlias = nsAlias || defAlias;
      if (rootAlias) addShimConst(rootAlias, 'window.d3');
      if (named) {
        for (const { imported, local } of parseNamedSpecifiers(named)) {
          addShimConst(local, `(window.d3 && window.d3.${imported})`);
        }
      }
    }
  );

  // GSAP imports -> window.gsap
  src = stripModuleImport(
    src,
    (spec) => spec === 'gsap' || spec.startsWith('gsap/'),
    (nsAlias, defAlias, named) => {
      const rootAlias = nsAlias || defAlias;
      if (rootAlias) {
        addShimConst(rootAlias, rootAlias === 'gsap' ? 'window.gsap' : '(window.gsap || {})');
      }
      if (named) {
        for (const { imported, local } of parseNamedSpecifiers(named)) {
          if (imported === 'gsap') {
            addShimConst(local, 'window.gsap');
          } else {
            addShimConst(local, `(window.${imported} || (window.gsap && window.gsap.${imported}) || {})`);
          }
        }
      }
    }
  );

  // Chart.js imports -> window.Chart
  src = stripModuleImport(
    src,
    (spec) => spec === 'chart.js' || spec.startsWith('chart.js/'),
    (nsAlias, defAlias, named) => {
      const rootAlias = nsAlias || defAlias;
      if (rootAlias) addShimConst(rootAlias, 'window.Chart');
      if (named) {
        for (const { imported, local } of parseNamedSpecifiers(named)) {
          if (imported === 'Chart') {
            addShimConst(local, 'window.Chart');
          } else if (imported === 'registerables') {
            addShimConst(local, '(window.Chart && window.Chart.registerables) || []');
          } else {
            addShimConst(local, `(window.Chart && window.Chart.${imported}) || window.Chart`);
          }
        }
      }
    }
  );

  // Framer Motion (`framer-motion` / `motion/react`) -> lightweight React HTML/SVG shims
  let needsMotionProxy = false;
  const motionAliases = new Set<string>();
  const animatePresenceAliases = new Set<string>();
  const motionHookNames = new Set<string>();

  src = stripModuleImport(
    src,
    (spec) => spec === 'framer-motion' || spec === 'motion/react',
    (_ns, _def, named) => {
      if (named) {
        for (const { imported, local } of parseNamedSpecifiers(named)) {
          if (imported === 'motion' || imported === 'm') {
            needsMotionProxy = true;
            motionAliases.add(local);
          } else if (imported === 'AnimatePresence') {
            animatePresenceAliases.add(local);
          } else {
            motionHookNames.add(local);
          }
        }
      }
    }
  );

  // Recharts imports -> window.Recharts with safe fallback React components
  let needsRechartsShim = false;
  const rechartsAliases: Array<{ imported: string; local: string }> = [];
  const rechartsNamespaces = new Set<string>();
  src = stripModuleImport(
    src,
    (spec) => spec === 'recharts' || spec.startsWith('recharts/'),
    (nsAlias, defAlias, named) => {
      needsRechartsShim = true;
      const rootAlias = nsAlias || defAlias;
      if (rootAlias) rechartsNamespaces.add(rootAlias);
      if (named) {
        for (const spec of parseNamedSpecifiers(named)) {
          rechartsAliases.push(spec);
        }
      }
    }
  );

  // canvas-confetti imports -> window.confetti safe wrapper
  src = stripModuleImport(
    src,
    (spec) => spec === 'canvas-confetti',
    (nsAlias, defAlias, named) => {
      const rootAlias = nsAlias || defAlias;
      if (rootAlias) {
        addShimConst(
          rootAlias,
          `(...args) => (typeof window !== 'undefined' && typeof window.confetti === 'function' ? window.confetti(...args) : Promise.resolve())`
        );
      }
      if (named) {
        for (const { imported, local } of parseNamedSpecifiers(named)) {
          if (imported === 'default' || imported === 'confetti') {
            addShimConst(
              local,
              `(...args) => (typeof window !== 'undefined' && typeof window.confetti === 'function' ? window.confetti(...args) : Promise.resolve())`
            );
          } else {
            addShimConst(local, `(window.confetti && window.confetti.${imported}) || (() => {})`);
          }
        }
      }
    }
  );

  const lucideImports: Array<{ imported: string; local: string }> = [];
  src = stripModuleImport(src, (spec) => spec === 'lucide-react', (_ns, _def, named) => {
    if (named) {
      parseNamedSpecifiers(named).forEach(({ imported, local }) => {
        lucideImports.push({ imported, local });
      });
    }
  });

  // Catch-all guard: strip any remaining unrecognized ESM imports so Babel never emits `require(...)`
  src = stripModuleImport(src, () => true, () => {});

  // Convert `export default function Name` or `export default Name` cleanly
  let detectedRootName = 'App';
  const expFuncMatch = src.match(/export\s+default\s+function\s+([A-Za-z_$][\w$]*)/);
  if (expFuncMatch?.[1]) {
    detectedRootName = expFuncMatch[1];
    src = src.replace(/export\s+default\s+function\s+/, 'function ');
  } else {
    const expAnonMatch = src.match(/export\s+default\s+(?:function\s*\(|(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>)/);
    if (expAnonMatch) {
      src = src.replace(/export\s+default\s+/, 'const App = ');
      detectedRootName = 'App';
    } else {
      const expIdMatch = src.match(/export\s+default\s+([A-Za-z_$][\w$]*)\s*;?/);
      if (expIdMatch?.[1]) {
        detectedRootName = expIdMatch[1];
        src = src.replace(/export\s+default\s+[A-Za-z_$][\w$]*\s*;?/, '');
      }
    }
  }
  src = src.replace(/export\s+(?=(?:const|let|var|function|class|type|interface)\b)/g, '');

  // Ensure standard React hooks are destructured from window.React
  const standardHooks = ['useState', 'useEffect', 'useRef', 'useMemo', 'useCallback', 'useReducer', 'useContext', 'Fragment'];
  const allHooks = Array.from(new Set([...standardHooks, ...usesHooks])).filter((h) => h && !destructuredDeclared.has(h));

  const lucideShims = lucideImports.length > 0
    ? [
        `const __LUCIDE_ICON_PATHS = {
  Play: [['polygon', { points: '6 3 20 12 6 21 6 3' }]],
  Pause: [['rect', { x: 6, y: 4, width: 4, height: 16 }], ['rect', { x: 14, y: 4, width: 4, height: 16 }]],
  RotateCcw: [['path', { d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }], ['path', { d: 'M3 3v5h5' }]],
  Sparkles: [['path', { d: 'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z' }], ['path', { d: 'M20 3v4' }], ['path', { d: 'M22 5h-4' }]],
  Check: [['path', { d: 'M20 6 9 17l-5-5' }]],
  X: [['path', { d: 'M18 6 6 18' }], ['path', { d: 'm6 6 12 12' }]],
  Search: [['circle', { cx: 11, cy: 11, r: 8 }], ['path', { d: 'm21 21-4.3-4.3' }]],
  ArrowRight: [['path', { d: 'M5 12h14' }], ['path', { d: 'm12 5 7 7-7 7' }]],
  Download: [['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }], ['polyline', { points: '7 10 12 15 17 10' }], ['line', { x1: 12, x2: 12, y1: 15, y2: 3 }]],
  Settings: [['path', { d: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
  Sun: [['circle', { cx: 12, cy: 12, r: 4 }], ['path', { d: 'M12 2v2' }], ['path', { d: 'M12 20v2' }], ['path', { d: 'm4.93 4.93 1.41 1.41' }], ['path', { d: 'm17.66 17.66 1.41 1.41' }], ['path', { d: 'M2 12h2' }], ['path', { d: 'M20 12h2' }], ['path', { d: 'm6.34 17.66-1.41 1.41' }], ['path', { d: 'm19.07 4.93-1.41 1.41' }]],
  Moon: [['path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' }]]
};
const __createLucideSvg = (iconName) => (props) => {
  const nodes = __LUCIDE_ICON_PATHS[iconName] || [['circle', { cx: 12, cy: 12, r: 8 }], ['circle', { cx: 12, cy: 12, r: 3 }]];
  const size = props?.size || undefined;
  return React.createElement(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      width: size || (props?.className ? undefined : 18),
      height: size || (props?.className ? undefined : 18),
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: props?.color || 'currentColor',
      strokeWidth: props?.strokeWidth || 2,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      className: props?.className || 'inline-block shrink-0',
      'aria-hidden': 'true',
      style: props?.style,
    },
    ...nodes.map((item, idx) => React.createElement(item[0], Object.assign({ key: idx }, item[1])))
  );
};`,
        ...lucideImports
          .filter((item, idx, arr) => arr.findIndex((x) => x.local === item.local) === idx)
          .filter((item) => !isDeclared(item.local))
          .map(({ imported, local }) => `const ${local} = __createLucideSvg('${imported}');`),
      ].join('\n')
    : '';

  const motionShimBlocks: string[] = [];
  if (needsMotionProxy) {
    motionShimBlocks.push(`const __MOTION_FILTERED_PROPS = { initial: 1, animate: 1, exit: 1, transition: 1, variants: 1, whileHover: 1, whileTap: 1, whileInView: 1, whileFocus: 1, whileDrag: 1, viewport: 1, layout: 1, layoutId: 1, drag: 1, dragConstraints: 1, dragElastic: 1, onAnimationComplete: 1 };
const __motionTagCache = {};
const __createMotionProxy = () => new Proxy({}, {
  get: (_target, tag) => {
    const key = String(tag || 'div');
    if (!__motionTagCache[key]) {
      __motionTagCache[key] = React.forwardRef((props, ref) => {
        const cleanProps = { ref };
        if (props) {
          for (const k of Object.keys(props)) {
            if (!__MOTION_FILTERED_PROPS[k]) cleanProps[k] = props[k];
          }
        }
        return React.createElement(key, cleanProps);
      });
    }
    return __motionTagCache[key];
  }
});`);
    for (const alias of motionAliases) {
      if (!isDeclared(alias)) {
        motionShimBlocks.push(`const ${alias} = __createMotionProxy();`);
      }
    }
  }
  for (const apAlias of animatePresenceAliases) {
    if (!isDeclared(apAlias)) {
      motionShimBlocks.push(`const ${apAlias} = (props) => React.createElement(React.Fragment, null, props ? props.children : null);`);
    }
  }
  for (const hk of motionHookNames) {
    if (!isDeclared(hk)) {
      motionShimBlocks.push(`const ${hk} = () => ({ start: () => Promise.resolve(), stop: () => {}, set: () => {}, current: true });`);
    }
  }

  const rechartsShimBlocks: string[] = [];
  if (needsRechartsShim) {
    rechartsShimBlocks.push(`const __getRechartsComp = (name) => {
  if (typeof window !== 'undefined' && window.Recharts && window.Recharts[name]) {
    return window.Recharts[name];
  }
  if (name === 'ResponsiveContainer') {
    return (props) => React.createElement('div', { style: { width: '100%', minHeight: props?.minHeight || 260, position: 'relative' } }, props?.children || null);
  }
  if (/Chart$/i.test(name)) {
    return (props) => React.createElement(
      'div',
      { style: { width: '100%', minHeight: 220, border: '1px dashed rgba(56,189,248,0.35)', borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#12151e', color: '#cbd5e1', fontSize: 13 } },
      React.createElement('div', { style: { fontWeight: 600, color: '#38bdf8', marginBottom: 4 } }, name + ' Preview Fallback'),
      React.createElement('div', { style: { fontSize: 11, color: '#94a3b8' } }, 'Recharts UMD unavailable — displaying safe container.'),
      props?.children || null
    );
  }
  return () => null;
};`);
    for (const nsAlias of rechartsNamespaces) {
      if (!isDeclared(nsAlias)) {
        rechartsShimBlocks.push(`const ${nsAlias} = new Proxy({}, { get: (_t, prop) => __getRechartsComp(String(prop)) });`);
      }
    }
    const seenRechartsLocals = new Set<string>();
    for (const { imported, local } of rechartsAliases) {
      if (seenRechartsLocals.has(local)) continue;
      if (isDeclared(local)) continue;
      seenRechartsLocals.add(local);
      rechartsShimBlocks.push(`const ${local} = __getRechartsComp('${imported}');`);
    }
  }

  const preamble = [
    allHooks.length > 0 ? `const { ${allHooks.join(', ')} } = React;` : '',
    ...shimLines,
    ...motionShimBlocks,
    ...rechartsShimBlocks,
    lucideShims,
  ]
    .filter(Boolean)
    .join('\n');

  const alreadyMounts = /createRoot\s*\(|ReactDOM\.render\s*\(/i.test(src);
  const autoMount = alreadyMounts
    ? ''
    : `\ntry {
  const __mountTarget = document.getElementById('root') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'root' }));
  const __RootComp = typeof ${detectedRootName} !== 'undefined' ? ${detectedRootName} : (typeof App !== 'undefined' ? App : null);
  if (__RootComp && typeof ReactDOM !== 'undefined') {
    if (ReactDOM.createRoot) {
      ReactDOM.createRoot(__mountTarget).render(React.createElement(__RootComp));
    } else if (ReactDOM.render) {
      ReactDOM.render(React.createElement(__RootComp), __mountTarget);
    }
  }
} catch (err) {
  console.error('React mount error:', err);
}`;

  return `${preamble}\n${src}\n${autoMount}`.trim();
}

/**
 * Rewrites inline HTML event handler attributes (onclick, onchange, oninput, onsubmit, etc.)
 * outside <script>/<style> blocks into data-oa-on* attributes so iframe srcDoc documents
 * inheriting strict `script-src-attr 'none'` CSP remain interactive via a safe delegated dispatcher.
 */
export function rewriteInlineEventHandlers(html: string): string {
  if (!html || !/\bon(?:click|change|input|submit|keydown|keyup|mouseover|mouseout)\s*=/i.test(html)) {
    return html;
  }
  // Split into protected blocks (<script>...</script>, <style>...</style>, comments) and normal markup
  const parts = html.split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<!--[\s\S]*?-->)/gi);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].replace(
      /<([a-zA-Z][\w:-]*)(\s[^<>]*?)>/g,
      (fullTag, tagName, attrs) => {
        if (!/\bon(?:click|change|input|submit|keydown|keyup|mouseover|mouseout)\s*=/i.test(attrs)) {
          return fullTag;
        }
        const rewrittenAttrs = attrs.replace(
          /\s(on(?:click|change|input|submit|keydown|keyup|mouseover|mouseout))\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
          (_m: string, attrName: string, dq?: string, sq?: string, bare?: string) => {
            const rawVal = dq ?? sq ?? bare ?? '';
            const safeAttr = `data-oa-${attrName.toLowerCase()}`;
            return ` ${safeAttr}="${rawVal.replace(/"/g, '&quot;')}"`;
          }
        );
        return `<${tagName}${rewrittenAttrs}>`;
      }
    );
  }
  return parts.join('');
}

/**
 * Prepares any model-generated HTML/JS/CSS/Three.js/React/Chart widget into a hardened,
 * responsive, non-collapsing, self-diagnosing standalone document safe for `<iframe srcDoc>`.
 */
export function prepareRunnableHtmlDocument(
  rawHtml: string,
  options: PrepareHtmlOptions = {}
): string {
  const title = (options.title || 'Interactive Workspace').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let code = (rawHtml || '').trim();

  if (!code) {
    return `<!DOCTYPE html><html><body style="margin:0;min-height:100vh;background:#0c0e14;color:#cbd5e1;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;padding:24px;">No preview content available yet.</body></html>`;
  }

  // Strip stray closing backticks if model appended ``` inside raw HTML
  code = code.replace(/^```[^\n]*\n/i, '').replace(/\r?\n?```$/i, '').trim();

  // Rewrite inline event attributes before embedding so inherited `script-src-attr 'none'` never kills buttons
  code = rewriteInlineEventHandlers(code);

  // If the snippet is un-wrapped JSX/TSX code instead of HTML, convert it cleanly
  if (
    !/<!doctype|<html|<body|<div|<canvas|<svg/i.test(code) &&
    (/(?:export\s+default\s+function|import\s+React\b|React\.createElement|useState\s*\()/i.test(code) ||
      /return\s*\(\s*<[A-Za-z]/.test(code))
  ) {
    code = buildReactStandaloneHtml(code, title);
  }

  // Transform any embedded <script type="text/babel"> blocks that contain raw ESM imports/exports
  code = code.replace(
    /(<script\b[^>]*type=["']text\/babel["'][^>]*>)([\s\S]*?)(<\/script>)/gi,
    (full, openTag, scriptBody, closeTag) => {
      if (/\bimport\s+[\s\S]*?\s+from\s+['"]|\bimport\s+['"][^'"]+['"]|\bexport\s+default\b/.test(scriptBody)) {
        return `${openTag}\n${transformBrowserJsxCode(scriptBody)}\n${closeTag}`;
      }
      return full;
    }
  );

  // Normalize importmap: extract any existing <script type="importmap"> so we place ONE valid importmap FIRST inside <head>
  let existingImportMapEntries: Record<string, string> = {};
  code = code.replace(/<script\b[^>]*type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/gi, (_match, jsonBody) => {
    try {
      const parsed = JSON.parse(String(jsonBody || '').trim());
      if (parsed && typeof parsed.imports === 'object' && parsed.imports) {
        existingImportMapEntries = { ...existingImportMapEntries, ...parsed.imports };
      }
    } catch {
      // ignore malformed author importmap; we rebuild a clean one
    }
    return '';
  });

  const hasChartScriptTag = /<script\b[^>]*src=["'][^"']*(?:chart(?:\.umd)?(?:\.min)?\.js|cdn\.jsdelivr\.net\/npm\/chart)[^"']*["']/i.test(code);
  const hasChartJs =
    /\bnew\s+Chart\s*\(|\bChart\.(?:register|defaults)\b|\bwindow\.Chart\b/i.test(code) &&
    !hasChartScriptTag &&
    !/cdn\.jsdelivr\.net\/npm\/chart|Chart\.min\.js/i.test(code);
  const chartCdnTag = hasChartJs
    ? '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"></script>\n'
    : '';

  const hasD3ScriptTag = /<script\b[^>]*src=["'][^"']*d3\.min\.js[^"']*["']/i.test(code) || /<script\b[^>]*src=["'][^"']*d3\.js[^"']*["']/i.test(code) || /<script\b[^>]*src=["'][^"']*d3\.v\d+\.min\.js[^"']*["']/i.test(code) || /cdn\.jsdelivr\.net\/npm\/d3|d3js\.org\/d3/i.test(code);
  const d3CdnTag =
    /\bd3\./.test(code) && !hasD3ScriptTag
      ? '<script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script>\n'
      : '';

  const hasGsapScriptTag = /<script\b[^>]*src=["'][^"']*gsap(?:\.min)?\.js[^"']*["']/i.test(code) || /cdn\.jsdelivr\.net\/npm\/gsap|cdnjs\.cloudflare\.com\/ajax\/libs\/gsap/i.test(code);
  const gsapCdnTag =
    /\bgsap\./.test(code) && !hasGsapScriptTag
      ? '<script src="https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js"></script>\n'
      : '';

  const hasRechartsScriptTag = /<script\b[^>]*src=["'][^"']*recharts(?:\.min)?\.js[^"']*["']/i.test(code) || /unpkg\.com\/recharts|cdn\.jsdelivr\.net\/npm\/recharts/i.test(code);
  const hasPropTypesScriptTag = /<script\b[^>]*src=["'][^"']*prop-types[^"']*["']/i.test(code);
  const needsRechartsUmd = /\bwindow\.Recharts\b|\b__getRechartsComp\b|from\s+['"]recharts\b/i.test(code) && !hasRechartsScriptTag;
  const rechartsCdnTag = needsRechartsUmd
    ? `${hasPropTypesScriptTag ? '' : '<script src="https://unpkg.com/prop-types@15.8.1/prop-types.min.js"></script>\n'}<script src="https://unpkg.com/recharts@2.12.7/umd/Recharts.js"></script>\n`
    : '';

  const hasConfettiScriptTag = /<script\b[^>]*src=["'][^"']*confetti(?:\.browser)?(?:\.min)?\.js[^"']*["']/i.test(code);
  const needsConfettiCdn =
    (/\bconfetti\s*\(|\bwindow\.confetti\b|from\s+['"]canvas-confetti['"]/i.test(code)) && !hasConfettiScriptTag;
  const confettiCdnTag = needsConfettiCdn
    ? '<script src="https://cdn.jsdelivr.net/npm/canvas-confetti@1.9.3/dist/confetti.browser.min.js"></script>\n'
    : '';

  const hasThree = /\bTHREE\b|from\s+['"]three|three(?:\.min|\.module)?\.js|WebGLRenderer/i.test(code);
  const isEsModuleThree =
    hasThree &&
    (Object.keys(existingImportMapEntries).length > 0 ||
      /from\s+['"]three(?:\/(?:addons|examples\/jsm)\/)?/i.test(code) ||
      /<script[^>]*type=["']module["']/i.test(code));

  // Strip legacy r128 / 0.128.0 Three.js / OrbitControls CDN tags cleanly so r170 ES Modules never collide with r128 globals
  if (hasThree) {
    code = code.replace(
      /<script\b[^>]*src=["'][^"']*(?:three\.js\/r128\/|three@0\.128\.0\/)[^"']*["'][^>]*>\s*<\/script>\s*/gi,
      ''
    );
  }

  const mergedImports: Record<string, string> = { ...existingImportMapEntries };
  if (hasThree) {
    if (!mergedImports['three'] || /r128|0\.128/i.test(mergedImports['three'])) {
      mergedImports['three'] = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';
    }
    if (!mergedImports['three/addons/'] || /r128|0\.128/i.test(mergedImports['three/addons/'])) {
      mergedImports['three/addons/'] = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/';
    }
    if (!mergedImports['three/examples/jsm/'] || /r128|0\.128/i.test(mergedImports['three/examples/jsm/'])) {
      mergedImports['three/examples/jsm/'] = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/';
    }
  }

  const importMapTag =
    Object.keys(mergedImports).length > 0
      ? `<script type="importmap">\n${JSON.stringify({ imports: mergedImports }, null, 2)}\n</script>\n`
      : '';

  // For legacy non-ESM Three.js snippets (without <script type="module">), bridge r170 ES Modules onto window.THREE cleanly
  let threeLegacyBridgeTag = '';
  if (hasThree && !isEsModuleThree) {
    threeLegacyBridgeTag = `<script type="module">
import * as _THREE from 'three';
import { OrbitControls as _OrbitControls } from 'three/addons/controls/OrbitControls.js';
if (typeof window !== 'undefined') {
  window.THREE = Object.assign({}, _THREE, { OrbitControls: _OrbitControls });
  window.dispatchEvent(new Event('three-ready'));
}
</script>\n`;
    // Defer inline classic <script> blocks that reference global THREE until r170 bridge sets window.THREE
    code = code.replace(
      /(<script(?![^>]*\b(?:src|type)=)[^>]*>)([\s\S]*?)(<\/script>)/gi,
      (full, openTag, body, closeTag) => {
        if (!/\bTHREE\b/.test(body)) return full;
        return `${openTag}\n(function __waitForThree(){ if (!window.THREE) { window.addEventListener('three-ready', __waitForThree, { once: true }); return; }\n${body}\n})();\n${closeTag}`;
      }
    );
  }
  const orbitCdnTag = '';
  const threeUmdTag = '';

  // Font Awesome 6 CDN for rich icons in games, dashboards, and portfolios
  const hasFontAwesome = /\bfa(?:-[a-z0-9-]+|\s+(?:fa-[a-z0-9-]+|solid|regular|brands))\b/i.test(code);
  const fontAwesomeTag = hasFontAwesome && !/font-awesome|all\.min\.css/i.test(code)
    ? '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css" />\n'
    : '';

  // Lucide HTML icon attribute auto-loader
  const hasLucideHtml = /\bdata-lucide\b|\blucide\.createIcons\b/i.test(code);
  const lucideCdnTag = hasLucideHtml && !/unpkg\.com\/lucide/i.test(code)
    ? '<script src="https://unpkg.com/lucide@latest/dist/umd/lucide.js"></script>\n<script>document.addEventListener("DOMContentLoaded",function(){if(window.lucide&&lucide.createIcons)lucide.createIcons();});setTimeout(function(){if(window.lucide&&lucide.createIcons)lucide.createIcons();},150);</script>\n'
    : '';

  // Auto-detect Tailwind utility classes so utility-styled snippets never render unstyled/broken
  const hasTailwindClasses =
    /class(?:Name)?=["'][^"']*(?:\bbg-(?:slate|zinc|gray|neutral|emerald|cyan|indigo|violet|amber|rose|black|white)|flex\b|grid-cols-|rounded-(?:xl|2xl|3xl|lg)|space-[xy]-|min-h-screen|h-screen)[^"']*["']/i.test(
      code
    );
  const needsTailwindCdn = (hasTailwindClasses || !/<!doctype|<html/i.test(code)) && !/cdn\.tailwindcss\.com|tailwindcss/i.test(code);
  const tailwindTag = needsTailwindCdn ? '<script src="https://cdn.tailwindcss.com"></script>\n' : '';

  // Auto-detect React JSX inside <script type="text/babel"> or <script> containing JSX / ReactDOM
  const needsBabel = /type=["']text\/babel["']/i.test(code) && !/babel(?:\.min)?\.js|@babel\/standalone/i.test(code);
  const needsReactUmd =
    (/\b(?:ReactDOM|React\.createElement|useState|useEffect)\b|type=["']text\/babel["']/i.test(code) || needsBabel) &&
    !/react(?:\.production\.min|\.development)?\.js/i.test(code);
  const reactCdnBundle = `${
    needsReactUmd
      ? '<script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>\n<script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>\n'
      : ''
  }${needsBabel ? '<script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>\n' : ''}`;

  // CRITICAL BLANK-PAGE FIX:
  // Ensure `html, body` NEVER collapse to height 0px when children use `height: 100%` or Three.js `clientHeight`
  const responsiveStyleTag = `<style id="__widget_responsive_guard">
html, body {
  width: 100%;
  min-height: max(100%, 360px);
  height: 100%;
  margin: 0;
  max-width: 100%;
  overflow-x: hidden;
}
#root, #app {
  min-height: 100%;
}
canvas, svg {
  max-width: 100%;
  touch-action: ${hasThree ? 'none !important' : 'manipulation'};
  -webkit-touch-callout: none;
  user-select: none;
}
${hasThree ? `canvas { display: block; cursor: grab; }\ncanvas:active { cursor: grabbing; }` : ''}
</style>`;

  const three3DAutoBinderScript = hasThree
    ? `<script id="__universal_3d_orbit_binder">
(function(){
  if (window.__three3DOrbitBinderInstalled) return;
  window.__three3DOrbitBinderInstalled = true;

  var isSoftwareWebGL = false;
  var webglSupported = false;
  var detectedRendererName = '';
  try {
    var probeCanvas = document.createElement('canvas');
    var probeGl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl') || probeCanvas.getContext('experimental-webgl');
    if (probeGl) {
      webglSupported = true;
      var dbgExt = probeGl.getExtension('WEBGL_debug_renderer_info');
      detectedRendererName = dbgExt ? String(probeGl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) || '') : String(probeGl.getParameter(probeGl.RENDERER) || '');
      if (/SwiftShader|llvmpipe|softpipe|Software Adapter|Microsoft Basic Render/i.test(detectedRendererName)) {
        isSoftwareWebGL = true;
      }
    }
  } catch(e) {
    webglSupported = false;
  }

  window.__tattva3dEnv = {
    webglSupported: webglSupported,
    isSoftwareWebGL: isSoftwareWebGL,
    recommendedPixelRatio: isSoftwareWebGL ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    rendererName: detectedRendererName
  };
  window.__v3d_low_poly_mode = isSoftwareWebGL;
  window.__v3d_pixel_ratio = window.__tattva3dEnv.recommendedPixelRatio;

  function showContextRecoveryNotice(show, customText) {
    var existing = document.getElementById('__v3d_context_notice');
    if (!show) {
      if (existing && existing.parentNode) existing.remove();
      return;
    }
    if (!document.body) return;
    if (existing) {
      if (customText) existing.textContent = customText;
      return;
    }
    var notice = document.createElement('div');
    notice.id = '__v3d_context_notice';
    notice.style.cssText = 'position:fixed;bottom:14px;left:50%;transform:translateX(-50%);background:#131620;color:#fde68a;border:1px solid rgba(251,191,36,0.45);padding:8px 14px;border-radius:10px;font:600 12px system-ui,sans-serif;z-index:99998;box-shadow:0 8px 24px rgba(0,0,0,0.5);';
    notice.textContent = customText || 'WebGL context paused — attempting automatic recovery (or click Reload).';
    document.body.appendChild(notice);
  }

  // Universal WebGL context-loss & touch-orbit safety (works for ES module Three.js r170 AND legacy globals)
  if (typeof HTMLCanvasElement !== 'undefined' && !HTMLCanvasElement.__tattvaWebglHooked) {
    HTMLCanvasElement.__tattvaWebglHooked = true;
    var origGetCtx = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, attrs) {
      var canvasEl = this;
      var isWebglReq = type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl';
      if (isWebglReq && !canvasEl.__tattvaContextGuarded) {
        canvasEl.__tattvaContextGuarded = true;
        canvasEl.style.touchAction = 'none';
        canvasEl.addEventListener('webglcontextlost', function(ev) {
          try { ev.preventDefault(); } catch(e) {}
          showContextRecoveryNotice(true);
        }, false);
        canvasEl.addEventListener('webglcontextrestored', function() {
          showContextRecoveryNotice(false);
        }, false);
      }
      var ctx = origGetCtx.apply(this, arguments);
      if (isWebglReq && !ctx) {
        showContextRecoveryNotice(true, 'WebGL 3D rendering is unavailable in this browser/device environment.');
      }
      return ctx;
    };
  }

  function interceptOrbitControls() {
    if (window.THREE && window.THREE.OrbitControls && !window.THREE.OrbitControls.__hooked) {
      var OrigOrbit = window.THREE.OrbitControls;
      window.THREE.OrbitControls = function(cam, dom) {
        var inst = new OrigOrbit(cam, dom);
        if (inst) {
          if (typeof inst.enableZoom === 'boolean') inst.enableZoom = true;
          if (typeof inst.enableRotate === 'boolean') inst.enableRotate = true;
          if (typeof inst.enablePan === 'boolean') inst.enablePan = true;
        }
        if (dom) {
          dom.__hasAuthorOrbitControls = true;
          dom.__authorOrbitInstance = inst;
          dom.style.touchAction = 'none';
          dom.style.cursor = 'grab';
        }
        return inst;
      };
      window.THREE.OrbitControls.prototype = OrigOrbit.prototype;
      window.THREE.OrbitControls.__hooked = true;
    }
  }

  function attachFallbackPointerOrbit(camera, domEl) {
    if (!domEl || domEl.__manualOrbitAttached) return;
    domEl.__manualOrbitAttached = true;
    domEl.style.touchAction = 'none';

    var isDragging = false;
    var prevX = 0;
    var prevY = 0;
    var target = (window.THREE && window.THREE.Vector3) ? new window.THREE.Vector3(0, 0, 0) : { x: 0, y: 0, z: 0 };
    var radius = 25;
    var theta = 0;
    var phi = Math.PI / 4;

    if (camera && camera.position) {
      var px = camera.position.x - target.x;
      var py = camera.position.y - target.y;
      var pz = camera.position.z - target.z;
      radius = Math.max(1, Math.sqrt(px * px + py * py + pz * pz) || 25);
      theta = Math.atan2(px, pz);
      phi = Math.acos(Math.max(-1, Math.min(1, py / radius)));
    }

    function updateCamera() {
      if (!camera || !camera.position) return;
      camera.position.x = target.x + radius * Math.sin(phi) * Math.sin(theta);
      camera.position.y = target.y + radius * Math.cos(phi);
      camera.position.z = target.z + radius * Math.sin(phi) * Math.cos(theta);
      if (typeof camera.lookAt === 'function') {
        camera.lookAt(target.x, target.y, target.z);
      }
    }

    var activePointers = {};
    domEl.addEventListener('pointerdown', function(e) {
      try { domEl.setPointerCapture(e.pointerId); } catch(err) {}
      activePointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (Object.keys(activePointers).length === 1) {
        isDragging = true;
        prevX = e.clientX;
        prevY = e.clientY;
        domEl.style.cursor = 'grabbing';
      }
    });
    domEl.addEventListener('pointermove', function(e) {
      if (activePointers[e.pointerId]) activePointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(activePointers);
      if (ids.length >= 2) {
        var p1 = activePointers[ids[0]], p2 = activePointers[ids[1]];
        var dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        if (domEl.__lastPinchDist) {
          radius = Math.max(2, Math.min(400, radius - (dist - domEl.__lastPinchDist) * 0.15));
          updateCamera();
        }
        domEl.__lastPinchDist = dist;
        return;
      }
      if (!isDragging) return;
      theta -= (e.clientX - prevX) * 0.008;
      phi = Math.max(0.05, Math.min(Math.PI - 0.05, phi - (e.clientY - prevY) * 0.008));
      prevX = e.clientX;
      prevY = e.clientY;
      updateCamera();
    });
    function onPointerEnd(e) {
      delete activePointers[e.pointerId];
      domEl.__lastPinchDist = null;
      if (Object.keys(activePointers).length === 0) {
        isDragging = false;
        domEl.style.cursor = 'grab';
      }
    }
    domEl.addEventListener('pointerup', onPointerEnd);
    domEl.addEventListener('pointercancel', onPointerEnd);
    domEl.addEventListener('wheel', function(e) {
      e.preventDefault();
      radius = Math.max(2, Math.min(400, radius + e.deltaY * 0.05));
      updateCamera();
    }, { passive: false });
  }

  var trackedObservers = [];
  var trackedRenderers = [];
  function trackObserver(ro) {
    if (ro && trackedObservers.indexOf(ro) === -1) trackedObservers.push(ro);
  }
  function trackRenderer(renderer) {
    if (renderer && trackedRenderers.indexOf(renderer) === -1) trackedRenderers.push(renderer);
  }
  window.__tattvaCleanup3d = function() {
    for (var i = 0; i < trackedObservers.length; i++) {
      try { trackedObservers[i].disconnect(); } catch(e) {}
    }
    trackedObservers = [];
    for (var j = 0; j < trackedRenderers.length; j++) {
      try {
        if (typeof trackedRenderers[j].setAnimationLoop === 'function') {
          trackedRenderers[j].setAnimationLoop(null);
        }
        if (typeof trackedRenderers[j].dispose === 'function') {
          trackedRenderers[j].dispose();
        }
      } catch(e) {}
    }
    trackedRenderers = [];
  };

  function interceptRenderer() {
    if (window.THREE && window.THREE.WebGLRenderer && !window.THREE.WebGLRenderer.__hooked) {
      var origRender = window.THREE.WebGLRenderer.prototype.render;
      window.THREE.WebGLRenderer.prototype.render = function(scene, camera) {
        var selfRenderer = this;
        var domEl = this.domElement;
        trackRenderer(selfRenderer);
        try {
          var targetDpr = window.__v3d_pixel_ratio || Math.min(window.devicePixelRatio || 1, 2);
          if (typeof selfRenderer.setPixelRatio === 'function' && selfRenderer.__v3dLastDpr !== targetDpr) {
            selfRenderer.__v3dLastDpr = targetDpr;
            selfRenderer.setPixelRatio(targetDpr);
          }
          if (window.__v3d_low_poly_mode && selfRenderer.shadowMap) {
            selfRenderer.shadowMap.enabled = false;
          }
          if (window.THREE && window.THREE.ACESFilmicToneMapping !== undefined && selfRenderer.toneMapping === 0) {
            selfRenderer.toneMapping = window.THREE.ACESFilmicToneMapping;
            selfRenderer.toneMappingExposure = 1.08;
          }
        } catch(e) {}

        if (domEl && camera && !domEl.__orbitControlsInitialized) {
          domEl.__orbitControlsInitialized = true;
          domEl.style.touchAction = 'none';
          domEl.style.cursor = 'grab';

          if (!domEl.__ctxLostHooked) {
            domEl.__ctxLostHooked = true;
            domEl.addEventListener('webglcontextlost', function(ev) {
              try { ev.preventDefault(); } catch(e) {}
              if (domEl.__autoResizeObserver) {
                try { domEl.__autoResizeObserver.disconnect(); } catch(e) {}
              }
            }, false);
          }

          if ((domEl.clientWidth < 10 || domEl.clientHeight < 10) && window.innerWidth > 40 && window.innerHeight > 40) {
            selfRenderer.setSize(window.innerWidth, window.innerHeight, false);
            if (typeof camera.updateProjectionMatrix === 'function') {
              camera.aspect = window.innerWidth / window.innerHeight;
              camera.updateProjectionMatrix();
            }
          }

          if (window.ResizeObserver && domEl.parentElement && !domEl.__resizeHooked) {
            domEl.__resizeHooked = true;
            try {
              var ro = new ResizeObserver(function(entries) {
                var entry = entries[0];
                if (!entry) return;
                var w = Math.max(160, Math.floor(entry.contentRect.width || window.innerWidth));
                var h = Math.max(160, Math.floor(entry.contentRect.height || window.innerHeight));
                if (w > 0 && h > 0 && camera && typeof camera.updateProjectionMatrix === 'function') {
                  camera.aspect = w / h;
                  camera.updateProjectionMatrix();
                  selfRenderer.setSize(w, h, false);
                }
              });
              ro.observe(domEl.parentElement);
              domEl.__autoResizeObserver = ro;
              trackObserver(ro);
            } catch(e) {}
          }

          setTimeout(function() {
            if (domEl.__hasAuthorOrbitControls) return;
            if (window.THREE && window.THREE.OrbitControls) {
              try {
                var ctrl = new window.THREE.OrbitControls(camera, domEl);
                ctrl.enableDamping = true;
                ctrl.dampingFactor = 0.05;
                ctrl.enableZoom = true;
                ctrl.enableRotate = true;
                ctrl.enablePan = true;
                domEl.__autoOrbitInstance = ctrl;
              } catch(e) {}
            }
            if (!domEl.__autoOrbitInstance && !domEl.__hasAuthorOrbitControls) {
              attachFallbackPointerOrbit(camera, domEl);
            }
          }, 60);
        }

        if (domEl && domEl.__authorOrbitInstance && typeof domEl.__authorOrbitInstance.update === 'function') {
          try { domEl.__authorOrbitInstance.update(); } catch(e) {}
        } else if (domEl && domEl.__autoOrbitInstance && typeof domEl.__autoOrbitInstance.update === 'function') {
          try { domEl.__autoOrbitInstance.update(); } catch(e) {}
        }
        return origRender.apply(this, arguments);
      };
      window.THREE.WebGLRenderer.__hooked = true;
    }
  }

  var attempts = 0;
  var timer = setInterval(function() {
    attempts++;
    interceptOrbitControls();
    interceptRenderer();
    if ((window.THREE && window.THREE.WebGLRenderer && window.THREE.WebGLRenderer.__hooked) || attempts > 35) {
      clearInterval(timer);
    }
  }, 60);
  window.addEventListener('pagehide', function() {
    clearInterval(timer);
    if (typeof window.__tattvaCleanup3d === 'function') window.__tattvaCleanup3d();
  });
  window.addEventListener('beforeunload', function() {
    clearInterval(timer);
    if (typeof window.__tattvaCleanup3d === 'function') window.__tattvaCleanup3d();
  });
})();
</script>`
    : '';

  const includeBlankWatchdog = options.includeBlankWatchdog !== false;
  const forwardConsole = Boolean(options.enableConsoleBridge);

  const runtimeGuardScript = `<script id="__widget_err_guard">
(function(){
  if (window.__widgetShimmed) return;
  window.__widgetShimmed = true;

  // Safe localStorage/sessionStorage fallback for sandboxed srcdoc/about:blank iframes
  (function() {
    var makeMemoryStorage = function() {
      var store = Object.create(null);
      return {
        getItem: function(k) { return Object.prototype.hasOwnProperty.call(store, String(k)) ? store[String(k)] : null; },
        setItem: function(k, v) { store[String(k)] = String(v); },
        removeItem: function(k) { delete store[String(k)]; },
        clear: function() { store = Object.create(null); },
        key: function(i) { var keys = Object.keys(store); return i >= 0 && i < keys.length ? keys[i] : null; },
        get length() { return Object.keys(store).length; }
      };
    };
    ['localStorage', 'sessionStorage'].forEach(function(prop) {
      try {
        var s = window[prop];
        var testKey = '__tattva_probe_' + prop;
        s.setItem(testKey, '1');
        s.removeItem(testKey);
      } catch (e) {
        try {
          Object.defineProperty(window, prop, { value: makeMemoryStorage(), configurable: true });
        } catch (defErr) {}
      }
    });
  })();

  // Safe history.pushState / replaceState & document.cookie shims for opaque srcDoc origins (prevents SecurityError crashes)
  try {
    if (window.history) {
      var origPush = window.history.pushState;
      var origReplace = window.history.replaceState;
      window.history.pushState = function() {
        try { return origPush.apply(window.history, arguments); } catch (e) { return undefined; }
      };
      window.history.replaceState = function() {
        try { return origReplace.apply(window.history, arguments); } catch (e) { return undefined; }
      };
    }
  } catch (e) {}
  try {
    var _testCookie = document.cookie;
    void _testCookie;
  } catch (cookieErr) {
    try {
      var _memCookie = '';
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get: function() { return _memCookie; },
        set: function(v) { _memCookie = String(v || ''); }
      });
    } catch (defCookieErr) {}
  }

  // Safe CSP-compliant delegated dispatcher for rewritten data-oa-on* inline handlers (zero eval / new Function)
  function _parseOaLiteral(tok, el, ev) {
    var t = String(tok || '').trim();
    if (!t) return undefined;
    if (t === 'this') return el;
    if (t === 'event' || t === 'e') return ev;
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t === 'null') return null;
    if (t === 'undefined') return undefined;
    if (/^-?\\d+(?:\\.\\d+)?$/.test(t)) return Number(t);
    var sq = t.match(/^'([\\s\\S]*)'$/);
    if (sq) return sq[1].replace(/\\\\'/g, "'");
    var dq = t.match(/^"([\\s\\S]*)"$/);
    if (dq) return dq[1].replace(/\\\\"/g, '"');
    return undefined;
  }
  function _splitOaArgs(rawArgs) {
    var out = [];
    var cur = '';
    var quote = null;
    for (var i = 0; i < rawArgs.length; i++) {
      var ch = rawArgs[i];
      if (quote) {
        cur += ch;
        if (ch === quote && rawArgs[i - 1] !== '\\\\') quote = null;
      } else if (ch === "'" || ch === '"') {
        quote = ch;
        cur += ch;
      } else if (ch === ',') {
        if (cur.trim()) out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function _resolveOaTarget(expr, el) {
    var s = String(expr || '').trim();
    if (s === 'this') return el;
    if (s === 'document.body') return document.body;
    if (s === 'document.documentElement') return document.documentElement;
    var byId = s.match(/^document\\.getElementById\\(\\s*(['"])([^'"]+)\\1\\s*\\)$/);
    if (byId) return document.getElementById(byId[2]);
    var byQs = s.match(/^document\\.querySelector\\(\\s*(['"])([^'"]+)\\1\\s*\\)$/);
    if (byQs) { try { return document.querySelector(byQs[2]); } catch (e) { return null; } }
    return null;
  }
  function _runOaHandler(code, el, ev) {
    var statements = String(code || '').split(/;(?=(?:[^'"]*['"][^'"]*['"])*[^'"]*$)/);
    var returnVal;
    for (var i = 0; i < statements.length; i++) {
      var stmt = statements[i].trim();
      if (!stmt) continue;
      if (stmt === 'return false') { if (ev && ev.preventDefault) ev.preventDefault(); returnVal = false; continue; }
      if (stmt === 'event.preventDefault()' || stmt === 'e.preventDefault()') { if (ev && ev.preventDefault) ev.preventDefault(); continue; }
      if (stmt === 'event.stopPropagation()' || stmt === 'e.stopPropagation()') { if (ev && ev.stopPropagation) ev.stopPropagation(); continue; }
      var returnCall = stmt.match(/^return\\s+([\\s\\S]+)$/);
      if (returnCall) stmt = returnCall[1].trim();

      // location.hash = '#section'
      var hashM = stmt.match(/^(?:window\\.)?location\\.hash\\s*=\\s*(['"])#?([^'"]+)\\1$/);
      if (hashM) {
        var hashEl = document.getElementById(hashM[2]);
        if (hashEl && hashEl.scrollIntoView) hashEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        continue;
      }
      // target.classList.toggle/add/remove('cls')
      var clsM = stmt.match(/^(.+?)\\.classList\\.(toggle|add|remove)\\(\\s*(['"])([^'"]+)\\3\\s*\\)$/);
      if (clsM) {
        var clsTarget = _resolveOaTarget(clsM[1], el);
        if (clsTarget && clsTarget.classList) clsTarget.classList[clsM[2]](clsM[4]);
        continue;
      }
      // target.scrollIntoView(...)
      var scrollM = stmt.match(/^(.+?)\\.scrollIntoView\\(([\\s\\S]*)\\)$/);
      if (scrollM) {
        var scrollTarget = _resolveOaTarget(scrollM[1], el);
        if (scrollTarget && scrollTarget.scrollIntoView) scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'start' });
        continue;
      }
      // target.style.prop = 'val'
      var styleM = stmt.match(/^(.+?)\\.style\\.([a-zA-Z]+)\\s*=\\s*(['"])([^'"]*)\\3$/);
      if (styleM) {
        var stTarget = _resolveOaTarget(styleM[1], el);
        if (stTarget && stTarget.style) stTarget.style[styleM[2]] = styleM[4];
        continue;
      }
      // Simple function call: fnName(arg1, arg2) or window.fnName(...)
      var fnM = stmt.match(/^(?:window\\.)?([a-zA-Z_$][\\w$]*)\\s*\\(([\\s\\S]*)\\)$/);
      if (fnM) {
        var fnName = fnM[1];
        var args = _splitOaArgs(fnM[2]).map(function(a) { return _parseOaLiteral(a, el, ev); });
        if (fnName === 'alert') { window.alert(args[0]); continue; }
        if (fnName === 'scrollTo') { window.scrollTo({ top: Number(args[0]) || 0, behavior: 'smooth' }); continue; }
        if (fnName === 'print') { try { window.print(); } catch (e) {} continue; }
        if (typeof window[fnName] === 'function') {
          try {
            var res = window[fnName].apply(el, args);
            if (res === false && returnCall) returnVal = false;
          } catch (fnErr) {
            forward('error', ['Handler error in ' + fnName + ': ' + (fnErr && fnErr.message ? fnErr.message : fnErr)]);
            showBanner('Button Error: ', (fnErr && fnErr.message) ? fnErr.message : String(fnErr), '#450a0a', '#ef4444', '#fecaca', true);
          }
        } else {
          forward('warn', ['Inline handler referenced undefined function: ' + fnName]);
        }
        continue;
      }
      forward('warn', ['Inline handler skipped under strict CSP: ' + stmt.slice(0, 80)]);
    }
    return returnVal;
  }

  ['click', 'change', 'input', 'submit', 'keydown', 'keyup', 'mouseover', 'mouseout'].forEach(function(evtName) {
    document.addEventListener(evtName, function(ev) {
      var target = ev.target;
      while (target && target !== document) {
        if (target.getAttribute) {
          var handlerCode = target.getAttribute('data-oa-on' + evtName);
          if (handlerCode) {
            if (evtName === 'submit') ev.preventDefault();
            var r = _runOaHandler(handlerCode, target, ev);
            if (r === false && ev.preventDefault) ev.preventDefault();
            return;
          }
        }
        target = target.parentNode;
      }
    }, true);
  });

  // White-screen navigation guard for <a href> inside srcDoc iframes
  document.addEventListener('click', function(ev) {
    var node = ev.target;
    while (node && node.tagName !== 'A') node = node.parentNode;
    if (!node || !node.getAttribute) return;
    var href = (node.getAttribute('href') || '').trim();
    var normalizedHref = href.replace(/[\\u0000-\\u0020]+/g, '');
    if (!href || href === '#') {
      ev.preventDefault();
      return;
    }
    if (href.charAt(0) === '#') {
      ev.preventDefault();
      var anchorId = href.slice(1);
      var dest = document.getElementById(anchorId) || document.querySelector('[name="' + anchorId.replace(/"/g, '') + '"]');
      if (dest && dest.scrollIntoView) {
        dest.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }
    if (/^(?:javascript:|vbscript:|data:)/i.test(normalizedHref)) {
      ev.preventDefault();
      return;
    }
    if (/^blob:/i.test(normalizedHref)) {
      var hasDownload = node.hasAttribute ? node.hasAttribute('download') : (node.getAttribute('download') !== null);
      if (hasDownload) {
        var downloadPermissionRestricted = false;
        try {
          if (window.frameElement && window.frameElement.getAttribute) {
            var sandboxAttr = window.frameElement.getAttribute('sandbox');
            if (sandboxAttr !== null && !/\\ballow-downloads\\b/i.test(sandboxAttr)) {
              downloadPermissionRestricted = true;
            }
          }
        } catch (sbErr) {
          downloadPermissionRestricted = true;
        }
        if (downloadPermissionRestricted || (typeof node.download !== 'string' && !('download' in node))) {
          showBanner('Download Fallback: ', 'इस सैंडबॉक्स प्रीव्यू में डायरेक्ट डाउनलोड सीमित है — कृपया कॉपी या टेक्स्ट प्रीव्यू फ़ॉलबैक का उपयोग करें।', '#0f172a', '#f59e0b', '#fef3c7', true);
        }
        return;
      }
      ev.preventDefault();
      showBanner('Preview Navigation: ', 'असुरक्षित/बिना download वाला blob लिंक रोका गया।', '#0f172a', '#38bdf8', '#e0f2fe', true);
      return;
    }
    if (/^(?:https?:\\/\\/|mailto:|tel:)/i.test(normalizedHref)) {
      var targetAttr = (node.getAttribute('target') || '').trim().toLowerCase();
      if (targetAttr === '_top' || targetAttr === '_parent') {
        ev.preventDefault();
        showBanner('Preview Navigation: ', 'बाहरी टॉप-लेवल रीडायरेक्ट रोका गया।', '#0f172a', '#ef4444', '#fecaca', true);
        return;
      }
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
      return;
    }
    // Block relative navigation (about.html, /contact, ./page) and protocol-relative redirects that blank srcDoc into a white screen
    ev.preventDefault();
    showBanner('Preview Navigation: ', 'अधूरा/लोकल लिंक ("' + href + '") प्रीव्यू को वाइट स्क्रीन होने से बचाने के लिए रोका गया।', '#0f172a', '#38bdf8', '#e0f2fe', true);
  }, true);

  // Prevent un-handled <form> submits from reloading srcDoc into a blank white page
  document.addEventListener('submit', function(ev) {
    if (!ev.defaultPrevented) {
      ev.preventDefault();
      showBanner('Form Preview: ', 'फ़ॉर्म सबमिट हो गया (प्रीव्यू को रीलोड होने से बचाया गया)।', '#0f172a', '#22c55e', '#dcfce7', true);
    }
  }, false);

  // DOMContentLoaded & window.onload safeguard for srcDoc iframes
  var origDocAdd = document.addEventListener;
  document.addEventListener = function(type, listener, options) {
    if (type === 'DOMContentLoaded' && (document.readyState === 'interactive' || document.readyState === 'complete')) {
      setTimeout(function() {
        try { listener.call(document, new Event('DOMContentLoaded')); } catch(e) { console.error('DOMContentLoaded callback error:', e); }
      }, 0);
    }
    return origDocAdd.apply(document, arguments);
  };
  var origWinAdd = window.addEventListener;
  window.addEventListener = function(type, listener, options) {
    if (type === 'load' && document.readyState === 'complete') {
      setTimeout(function() {
        try { listener.call(window, new Event('load')); } catch(e) { console.error('window load callback error:', e); }
      }, 0);
    }
    return origWinAdd.apply(window, arguments);
  };

  // Canvas 2D/3D non-zero dimension auto-adapter (prevents 0x0 canvas collapse)
  if (typeof HTMLCanvasElement !== 'undefined' && !HTMLCanvasElement.__sizeHooked) {
    HTMLCanvasElement.__sizeHooked = true;
    var origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, attrs) {
      if ((!this.width || this.width === 0) || (!this.height || this.height === 0)) {
        var p = this.parentElement;
        var pw = p ? p.clientWidth : window.innerWidth;
        var ph = p ? p.clientHeight : window.innerHeight;
        this.width = Math.max(320, pw || 800);
        this.height = Math.max(240, ph || 500);
      }
      return origGetContext.apply(this, arguments);
    };
  }

  var forwardConsole = ${forwardConsole ? 'true' : 'false'};
  var emittedErrCount = 0;
  var emittedErrKeys = Object.create(null);
  function postPreviewError(errType, message, line, col, stack) {
    try {
      var cleanMsg = String(message || 'Execution error').slice(0, 1000);
      var key = String(errType || 'runtime') + '|' + cleanMsg.slice(0, 180) + '|' + (line || 0) + ':' + (col || 0);
      if (Object.prototype.hasOwnProperty.call(emittedErrKeys, key)) return;
      if (emittedErrCount >= 10) return;
      emittedErrKeys[key] = true;
      emittedErrCount++;
      var payload = {
        type: errType || 'runtime',
        message: cleanMsg,
        line: (typeof line === 'number' && line > 0) ? line : undefined,
        col: (typeof col === 'number' && col > 0) ? col : undefined,
        stack: stack ? String(stack).slice(0, 2000) : undefined,
        timestamp: Date.now()
      };
      window.parent.postMessage({ source: 'omniagent-preview-error', payload: payload }, '*');
      window.parent.postMessage({ type: 'WIDGET_RUNTIME_ERROR', error: cleanMsg }, '*');
    } catch(postErr) {}
  }

  function formatConsoleArgs(args) {
    return Array.prototype.slice.call(args).map(function(item) {
      if (item instanceof Error) return item.stack || item.message || String(item);
      if (typeof item === 'object' && item !== null) { try { return JSON.stringify(item); } catch(e) { return String(item); } }
      return String(item);
    }).join(' ');
  }

  function forward(lvl, args) {
    if (!forwardConsole) return;
    try {
      var txt = formatConsoleArgs(args);
      window.parent.postMessage({ type: 'DEVLAB_CONSOLE', level: lvl, text: txt, time: new Date().toLocaleTimeString() }, '*');
    } catch(e) {}
  }

  var _origConsoleLog = console.log;
  var _origConsoleWarn = console.warn;
  var _origConsoleErr = console.error;
  var _origConsoleInfo = console.info;
  console.error = function() {
    _origConsoleErr.apply(console, arguments);
    if (forwardConsole) forward('error', arguments);
    var errTxt = formatConsoleArgs(arguments);
    var firstErr = null;
    for (var idx = 0; idx < arguments.length; idx++) {
      if (arguments[idx] instanceof Error) { firstErr = arguments[idx]; break; }
    }
    postPreviewError('console.error', errTxt, undefined, undefined, firstErr && firstErr.stack ? firstErr.stack : undefined);
  };
  if (forwardConsole) {
    console.log = function(){ _origConsoleLog.apply(console, arguments); forward('log', arguments); };
    console.warn = function(){ _origConsoleWarn.apply(console, arguments); forward('warn', arguments); };
    console.info = function(){ _origConsoleInfo.apply(console, arguments); forward('info', arguments); };
  }

  var showBanner = function(prefix, msg, bg, border, color, autoHide) {
    var host = document.body || document.documentElement;
    if (!host) return;
    var old = document.getElementById('__widget_err_banner');
    if (old) old.remove();
    var b = document.createElement('div');
    b.id = '__widget_err_banner';
    b.style.cssText = 'position:fixed;bottom:10px;left:10px;right:10px;background:'+bg+';color:'+color+';border:1px solid '+border+';padding:8px 12px;border-radius:10px;font:12px/1.4 system-ui,sans-serif;z-index:99999;box-shadow:0 8px 24px rgba(0,0,0,0.45);';
    b.textContent = prefix + String(msg || '');
    host.appendChild(b);
    if (autoHide) setTimeout(function(){ if (b && b.parentNode) b.remove(); }, 4500);
  };
  window.alert = function(msg){ showBanner('Notice: ', msg, '#0f172a', '#06b6d4', '#cffafe', true); };
  window.confirm = function(msg){ showBanner('Confirm (auto-OK in preview): ', msg, '#0f172a', '#38bdf8', '#e0f2fe', true); return true; };
  window.prompt = function(msg, def){ showBanner('Prompt (preview fallback): ', msg, '#0f172a', '#a855f7', '#f3e8ff', true); return typeof def === 'string' ? def : ''; };

  window.addEventListener('error', function(e) {
    if (e && e.target && (e.target.tagName === 'IMG' || e.target.tagName === 'LINK' || e.target.tagName === 'AUDIO' || e.target.tagName === 'VIDEO')) {
      // Harmless asset missing (optional texture/audio/icon) - ignore so UI doesn't spoil
      return;
    }
    var txt = (e && e.message) ? e.message : 'Execution error';
    var errStack = (e && e.error && e.error.stack) ? e.error.stack : undefined;
    var errLine = (e && typeof e.lineno === 'number') ? e.lineno : undefined;
    var errCol = (e && typeof e.colno === 'number') ? e.colno : undefined;
    forward('error', [txt]);
    postPreviewError('onerror', txt, errLine, errCol, errStack);
    showBanner('Runtime Error: ', txt, '#450a0a', '#ef4444', '#fecaca', false);
  }, true);

  window.addEventListener('unhandledrejection', function(e) {
    var reasonObj = e && e.reason ? e.reason : null;
    var reason = reasonObj ? (reasonObj.message || String(reasonObj)) : 'Unhandled module promise error';
    var stack = reasonObj && reasonObj.stack ? reasonObj.stack : undefined;
    forward('error', [reason]);
    postPreviewError('unhandledrejection', reason, undefined, undefined, stack);
    showBanner('Module Error: ', reason, '#450a0a', '#ef4444', '#fecaca', false);
  });

  function reportPreviewHeartbeat() {
    try {
      var canvases = document.querySelectorAll ? Array.prototype.slice.call(document.querySelectorAll('canvas')) : [];
      var zeroSizeCanvases = 0;
      var maxW = 0;
      var maxH = 0;
      for (var i = 0; i < canvases.length; i++) {
        var c = canvases[i];
        var rect = c.getBoundingClientRect ? c.getBoundingClientRect() : { width: c.width || 0, height: c.height || 0 };
        var effectiveW = Math.max(rect.width || 0, c.width || 0);
        var effectiveH = Math.max(rect.height || 0, c.height || 0);
        if (rect.width <= 0 || rect.height <= 0 || c.width <= 0 || c.height <= 0) {
          zeroSizeCanvases++;
        }
        if (effectiveW > maxW) maxW = Math.round(effectiveW);
        if (effectiveH > maxH) maxH = Math.round(effectiveH);
      }
      var vpW = Math.max(window.innerWidth || 0, maxW);
      var vpH = Math.max(window.innerHeight || 0, maxH);
      window.parent.postMessage({
        source: 'omniagent-preview-ready',
        payload: {
          hasCanvas: canvases.length > 0,
          canvasCount: canvases.length,
          zeroSizeCanvases: zeroSizeCanvases,
          width: vpW,
          height: vpH,
          timestamp: Date.now()
        }
      }, '*');
      if (canvases.length > 0 && zeroSizeCanvases === canvases.length) {
        postPreviewError('zero_size_canvas', 'Canvas rendered with zero width or height (0x0 container). Ensure html, body, and container use explicit height (e.g. 100vh) and ResizeObserver.');
      }
    } catch(hbErr) {}
  }

  function scheduleHeartbeat() {
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(function() {
        window.requestAnimationFrame(function() {
          setTimeout(reportPreviewHeartbeat, 180);
        });
      });
    } else {
      setTimeout(reportPreviewHeartbeat, 250);
    }
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    scheduleHeartbeat();
  } else {
    document.addEventListener('DOMContentLoaded', scheduleHeartbeat, { once: true });
  }

  // Track requestAnimationFrame loops so iframe unload cancels active animations cleanly
  if (typeof window.requestAnimationFrame === 'function' && typeof window.cancelAnimationFrame === 'function') {
    var trackedRafIds = new Set();
    var origRaf = window.requestAnimationFrame.bind(window);
    var origCancelRaf = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = function(cb) {
      var id = origRaf(function(ts) {
        trackedRafIds.delete(id);
        return cb(ts);
      });
      trackedRafIds.add(id);
      if (trackedRafIds.size > 60) {
        var first = trackedRafIds.values().next().value;
        if (first !== undefined) trackedRafIds.delete(first);
      }
      return id;
    };
    window.cancelAnimationFrame = function(id) {
      trackedRafIds.delete(id);
      return origCancelRaf(id);
    };
    var cancelAllTrackedRafs = function() {
      trackedRafIds.forEach(function(id) {
        try { origCancelRaf(id); } catch(err) {}
      });
      trackedRafIds.clear();
    };
    window.addEventListener('pagehide', cancelAllTrackedRafs);
    window.addEventListener('beforeunload', cancelAllTrackedRafs);
  }
  ${
    includeBlankWatchdog
      ? `setTimeout(function() {
    try {
      if (document.getElementById('__widget_err_banner')) return;
      var body = document.body;
      if (!body) return;
      var canvases = Array.prototype.slice.call(document.querySelectorAll('canvas'));
      var hasSizedCanvas = canvases.some(function(c) {
        var r = c.getBoundingClientRect();
        return r.width > 8 && r.height > 8;
      });
      var svgs = Array.prototype.slice.call(document.querySelectorAll('svg'));
      var hasSizedSvg = svgs.some(function(s) {
        var r = s.getBoundingClientRect();
        return r.width > 8 && r.height > 8;
      });
      var visibleText = (body.innerText || '').replace(/\\s+/g, '').trim();
      if (!hasSizedCanvas && !hasSizedSvg && visibleText.length === 0) {
        postPreviewError('blank_preview', 'Blank preview detected after render: no visible text, SVG, or sized canvas.');
        showBanner('Preview Diagnostic: ', 'कोई दृश्य रेंडर नहीं हुआ — ऊपर Reload (↻) या "AI ठीक करें" बटन दबाएं।', '#172554', '#38bdf8', '#e0f2fe', false);
      }
    } catch(e) {}
  }, 3500);`
      : ''
  }
})();
</script>`;

  // IMPORTANT ORDER inside <head>: importmap MUST come before ANY <script> tag (especially module scripts)!
  const firstHeadBundle = `${importMapTag}${runtimeGuardScript}\n${fontAwesomeTag}${lucideCdnTag}${tailwindTag}${reactCdnBundle}${threeLegacyBridgeTag}${threeUmdTag}${chartCdnTag}${d3CdnTag}${gsapCdnTag}${confettiCdnTag}${orbitCdnTag}`;
  const lateHeadBundle = `${rechartsCdnTag}${responsiveStyleTag}\n${three3DAutoBinderScript}`.trim();

  if (!/<!doctype|<html/i.test(code)) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  ${firstHeadBundle}
  ${lateHeadBundle}
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background-color: #0c0e14;
      color: #f1f5f9;
      margin: 0;
      padding: 12px;
    }
  </style>
</head>
<body>
  ${code}
</body>
</html>`;
  }

  // Ensure incomplete truncated HTML has closing body/html tags
  if (/<body[\s>]/i.test(code) && !/<\/body>/i.test(code)) {
    code += '\n</body>';
  }
  if (!/<\/html>/i.test(code)) {
    code += '\n</html>';
  }

  if (/<head[\s>]/i.test(code)) {
    code = code.replace(/<head[^>]*>/i, (m) => `${m}\n${firstHeadBundle}`);
  } else {
    code = code.replace(/<html[^>]*>/i, (m) => `${m}\n<head>\n${firstHeadBundle}\n</head>`);
  }

  if (/<\/head>/i.test(code)) {
    code = code.replace(/<\/head>/i, `${lateHeadBundle}\n</head>`);
  } else if (/<body[\s>]/i.test(code)) {
    code = code.replace(/<body[^>]*>/i, (m) => `${lateHeadBundle}\n${m}`);
  } else {
    code = `${code}\n${lateHeadBundle}`;
  }

  return code;
}

export const prepareInteractiveWidgetHtml = prepareRunnableHtmlDocument;
