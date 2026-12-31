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
      rolldownOptions: {
        external: ['ioredis', 'redis-errors', '@arcjet/node', 'sharp'],
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (/[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react-vendor';
            if (/[\\/](firebase|@firebase)[\\/]/.test(id)) return 'firebase-vendor';
            if (/[\\/](@codesandbox|sandpack)[\\/]/.test(id)) return 'sandpack-vendor';
            if (/[\\/](d3|leaflet|@vis\.gl)[\\/]/.test(id)) return 'maps-d3-vendor';
            if (/[\\/](motion|framer-motion|lucide-react)[\\/]/.test(id)) return 'ui-motion-vendor';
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
