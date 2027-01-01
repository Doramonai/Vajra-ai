import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, type PluginOption } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(async () => {
  const analyzePlugins: PluginOption[] =
    process.env.ANALYZE === 'true'
      ? [
          (await import('rollup-plugin-visualizer')).visualizer({
            open: false,
            filename: 'dist/stats.html',
            gzipSize: true,
            brotliSize: true,
          }) as unknown as PluginOption,
        ]
      : [];

  return {
    plugins: [
      {
        name: 'dev-only-hmr-guard',
        apply: 'serve',
        transformIndexHtml() {
          return [
            {
              tag: 'script',
              attrs: { src: '/hmr-guard.js' },
              injectTo: 'head-prepend',
            },
          ];
        },
      },
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png'],
        manifest: {
          id: '/',
          name: 'तत्व AI - Mitra Personal AI',
          short_name: 'तत्व AI',
          description: 'सोचने, समझने और बनाने में मदद। Text, vision और files के लिए personal AI companion.',
          theme_color: '#08090C',
          background_color: '#08090C',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          shortcuts: [
            {
              name: 'Tattva Live',
              short_name: 'Live',
              description: 'Launch Tattva Live voice and camera assistant directly without APK',
              url: '/?mode=live',
              icons: [
                {
                  src: '/pwa-192x192.png',
                  sizes: '192x192',
                  type: 'image/png',
                },
              ],
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 8000000,
          navigateFallbackDenylist: [/^\/api\//, /^\/__aistudio_internal_control_plane\//, /^\/healthz/, /^\/readyz/, /^\/livez/, /^\/metrics/, /^\/ws/],
          runtimeCaching: [
            {
              urlPattern: ({ url }) =>
                url.pathname.startsWith('/__aistudio_internal_control_plane/') ||
                url.pathname.startsWith('/api/') ||
                url.pathname === '/healthz' ||
                url.pathname === '/readyz' ||
                url.pathname === '/livez',
              handler: 'NetworkOnly',
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
      ...analyzePlugins,
    ],
    optimizeDeps: {
      exclude: ['ioredis', 'redis-errors', '@arcjet/node', 'sharp'],
    },
    build: {
      rollupOptions: {
        external: ['ioredis', 'redis-errors', '@arcjet/node', 'sharp'],
        onwarn: (warning: any, defaultHandler: any) => {
          if (
            warning?.code === 'INEFFECTIVE_DYNAMIC_IMPORT' ||
            (typeof warning?.message === 'string' &&
              (warning.message.includes('INEFFECTIVE_DYNAMIC_IMPORT') ||
                warning.message.includes('AndroidBridge')))
          ) {
            return;
          }
          if (typeof defaultHandler === 'function') {
            defaultHandler(warning);
          }
        },
        output: {
          manualChunks(id: string) {
            if (
              /[\\/]src[\\/]lib[\\/]prism(Global|Setup)\.ts$/.test(id) ||
              /[\\/]node_modules[\\/]prismjs[\\/]/.test(id)
            ) {
              return 'prism-vendor';
            }
            if (/[\\/]src[\\/]components[\\/]ModelArenaModal/.test(id)) {
              return 'ModelArenaModal';
            }
            if (/[\\/]src[\\/]components[\\/]ModelBenchmarkDashboard/.test(id)) {
              return 'ModelBenchmarkDashboard';
            }
            if (/[\\/]src[\\/]components[\\/]DevelopmentLab/.test(id)) {
              return 'DevelopmentLab';
            }
            if (
              /[\\/]src[\\/]components[\\/]IdeMonacoEditor/.test(id) ||
              /[\\/]node_modules[\\/]@monaco-editor/.test(id)
            ) {
              return 'monaco-vendor';
            }
            if (!id.includes('node_modules')) return undefined;
            if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react-vendor';
            if (/[\\/]node_modules[\\/]re2js[\\/]/.test(id)) return 're2js-vendor';
            if (/[\\/]node_modules[\\/](@firebase[\\/]firestore|firebase[\\/]firestore)[\\/]/.test(id)) {
              return 'firebase-firestore-vendor';
            }
            if (/[\\/]node_modules[\\/](firebase|@firebase)[\\/]/.test(id)) return 'firebase-auth-vendor';
            if (/[\\/]node_modules[\\/](@codemirror|@lezer)[\\/]/.test(id)) return 'codemirror-vendor';
            if (/[\\/]node_modules[\\/](@codesandbox|sandpack|static-browser-server|mime-db)[\\/]/.test(id)) {
              return 'sandpack-vendor';
            }
            if (/[\\/]node_modules[\\/]@google[\\/]genai[\\/]/.test(id)) return 'genai-vendor';
            if (/[\\/]node_modules[\\/]@radix-ui[\\/]/.test(id)) return 'radix-vendor';
            if (/[\\/]node_modules[\\/](dompurify|marked|zod)[\\/]/.test(id)) {
              return 'content-vendor';
            }
            if (/[\\/]node_modules[\\/]localforage[\\/]/.test(id)) return 'storage-vendor';
            if (/[\\/]node_modules[\\/](d3|leaflet|@vis\.gl)[\\/]/.test(id)) return 'maps-d3-vendor';
            if (/[\\/]node_modules[\\/](motion|framer-motion|lucide-react)[\\/]/.test(id)) return 'ui-motion-vendor';
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio preview environment to prevent WebSocket closed errors
      hmr: false,
      watch: null,
    },
  };
});
