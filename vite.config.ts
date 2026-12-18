import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const pdfLegacyWorkerSrc = path.resolve(
  import.meta.dirname,
  'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.js'
);

const isKitKatBuild = process.env.VITE_KITKAT_BUILD === 'true';

export default defineConfig(() => {
  const outDirName = isKitKatBuild ? 'dist-kitkat' : 'dist';
  return {
    plugins: [
      react(),
      legacy({
        targets: isKitKatBuild
          ? ['Android >= 4.4', 'Chrome >= 30']
          : ['Android >= 6', 'Chrome >= 60'],
        modernTargets: isKitKatBuild
          ? 'chrome >= 30, chromeAndroid >= 30'
          : 'chrome >= 60, chromeAndroid >= 60',
        modernPolyfills: !isKitKatBuild,
        renderLegacyChunks: true,
        additionalLegacyPolyfills: isKitKatBuild ? ['regenerator-runtime/runtime'] : [],
      }),
      // Serve & bundle PDF.js classic legacy worker at /pdf.worker.min.js
      {
        name: 'copy-pdfjs-legacy-worker',
        configureServer(server) {
          server.middlewares.use('/pdf.worker.min.js', (_req, res) => {
            if (fs.existsSync(pdfLegacyWorkerSrc)) {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              res.end(fs.readFileSync(pdfLegacyWorkerSrc));
            } else {
              res.statusCode = 404;
              res.end('PDF worker not found');
            }
          });
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(import.meta.dirname, outDirName);
          if (fs.existsSync(distDir) && fs.existsSync(pdfLegacyWorkerSrc)) {
            fs.copyFileSync(pdfLegacyWorkerSrc, path.resolve(distDir, 'pdf.worker.min.js'));
          }
        },
      },
      // For KitKat APK: rewrite index.html to load pure ES5 legacy scripts directly without
      // module tags, service workers, or external Google Fonts links that stall TLS 1.0 devices.
      ...(isKitKatBuild
        ? [
            {
              name: 'kitkat-pure-es5-html',
              resolveId(id: string) {
                if (id === 'virtual:pwa-register') return '\0virtual:pwa-register-kitkat';
                return null;
              },
              load(id: string) {
                if (id === '\0virtual:pwa-register-kitkat') {
                  return 'export function registerSW() { return function () {}; }';
                }
                return null;
              },
              apply: 'build' as const,
              closeBundle(error?: Error): void {
                if (error) return;
                const distDir = path.resolve(import.meta.dirname, outDirName);
                const htmlPath = path.resolve(distDir, 'index.html');
                if (!fs.existsSync(htmlPath)) return;
                let html = fs.readFileSync(htmlPath, 'utf8');

                const polyfillMatch = html.match(
                  /id="vite-legacy-polyfill"\s+src="([^"]+)"/
                );
                const entryMatch = html.match(
                  /id="vite-legacy-entry"\s+data-src="([^"]+)"/
                );
                const cssMatch = html.match(
                  /<link\s+rel="stylesheet"\s+crossorigin\s+href="([^"]+)">/
                );

                // Remove external Google Fonts links (TLS 1.2 handshake fails on Android 4.4.2)
                html = html.replace(
                  /<link[^>]+fonts\.g(?:oogleapis|static)\.com[^>]*>\s*/gi,
                  ''
                );
                // Remove module scripts & nomodule guards
                html = html.replace(/<script\s+type="module"[\s\S]*?<\/script>\s*/gi, '');
                html = html.replace(/<script\s+nomodule[\s\S]*?<\/script>\s*/gi, '');
                // Remove PWA manifest link
                html = html.replace(/<link\s+rel="manifest"[^>]*>\s*/gi, '');
                // Normalize CSS link
                if (cssMatch) {
                  html = html.replace(
                    cssMatch[0],
                    `<link rel="stylesheet" href="${cssMatch[1]}">`
                  );
                }

                // Inject pure ES5 script loaders before </body>
                const polyfillSrc = polyfillMatch ? polyfillMatch[1] : '';
                const entrySrc = entryMatch ? entryMatch[1] : '';
                const loaderTags = [
                  polyfillSrc ? `<script src="${polyfillSrc}"></script>` : '',
                  entrySrc
                    ? `<script>System.import(${JSON.stringify(entrySrc)});</script>`
                    : '',
                ]
                  .filter(Boolean)
                  .join('\n    ');

                html = html.replace('</body>', `    ${loaderTags}\n  </body>`);
                fs.writeFileSync(htmlPath, html, 'utf8');

                // Drop unused modern module JS chunks so the KitKat APK stays ~2MB smaller
                const assetsDir = path.resolve(distDir, 'assets');
                if (fs.existsSync(assetsDir)) {
                  const files = fs.readdirSync(assetsDir);
                  for (const file of files) {
                    if (file.endsWith('.js') && !file.includes('-legacy-')) {
                      fs.unlinkSync(path.resolve(assetsDir, file));
                    }
                  }
                }
              },
            },
          ]
        : [
            VitePWA({
              registerType: 'autoUpdate',
              includeAssets: [
                'icon.svg',
                'apple-touch-icon.png',
                'pwa-192x192.png',
                'pwa-512x512.png',
                'pwa-maskable-512x512.png',
                'pdf.worker.min.js',
              ],
              manifest: {
                id: '/',
                name: 'قَصّ ستوديو PDF | PDF Crop Studio',
                short_name: 'PDF Crop',
                description:
                  'عارض ملفات PDF احترافي ونظام قص دقيق متعدد الأدوات مع إدارة النتائج والتكامل مع Google Drive.',
                theme_color: '#2563eb',
                background_color: '#0f172a',
                display: 'standalone',
                orientation: 'any',
                start_url: '/',
                scope: '/',
                dir: 'rtl',
                lang: 'ar',
                categories: ['productivity', 'utilities'],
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
                file_handlers: [
                  {
                    action: '/',
                    accept: {
                      'application/pdf': ['.pdf'],
                    },
                  },
                ],
              },
              workbox: {
                mode: 'development',
                globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
                maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
                runtimeCaching: [
                  {
                    urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'google-fonts-cache',
                      expiration: {
                        maxEntries: 10,
                        maxAgeSeconds: 60 * 60 * 24 * 365,
                      },
                      cacheableResponse: {
                        statuses: [0, 200],
                      },
                    },
                  },
                  {
                    urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'gstatic-fonts-cache',
                      expiration: {
                        maxEntries: 10,
                        maxAgeSeconds: 60 * 60 * 24 * 365,
                      },
                      cacheableResponse: {
                        statuses: [0, 200],
                      },
                    },
                  },
                ],
              },
              devOptions: {
                enabled: false,
              },
            }),
          ]),
      // Copies src/assets into dist/ so root-relative URLs still resolve in production builds.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, outDirName);
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    build: {
      outDir: outDirName,
      emptyOutDir: true,
      // Prevent Vite 8's LightningCSS minifier from rewriting html[dir="rtl"] to :is(:lang(...))
      // or stripping vh/overflow/grid-gap fallbacks needed by Android 4.4.2 & 8.0 WebViews.
      cssMinify: false,
      chunkSizeWarningLimit: 1200,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
