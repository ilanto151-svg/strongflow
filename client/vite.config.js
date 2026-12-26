import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    // Installable app (PWA): home-screen icon, full screen, offline app shell.
    // 'prompt' = a new version waits until the user taps "Refresh" (never reloads mid-workout).
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['strongflow.jpg', 'apple-touch-icon.png'],
      manifest: {
        name: 'StrongFlow',
        short_name: 'StrongFlow',
        description: 'Remote Exercise Care Platform',
        lang: 'en',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#f0f4f8',
        theme_color: '#102d5c',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: '/maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        // Only the app itself is cached by the service worker.
        // API data is NOT cached here (see src/utils/offlineCache.js for the patient's own plan).
        globPatterns: ['**/*.{js,css,html,jpg,svg,ico}', 'apple-touch-icon.png', 'pwa-192x192.png'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/s\//],
        cleanupOutdatedCaches: true,
        // Exercise photos (/api/img/<sha256>): an address never changes for the same photo,
        // so the phone keeps each one after the first download and the plan opens faster
        // (and shows photos offline). If the phone has no room, it just downloads them again.
        runtimeCaching: [{
          urlPattern: ({ url }) => /\/api\/img\/[a-f0-9]{64}$/.test(url.pathname),
          handler: 'CacheFirst',
          options: {
            cacheName: 'sf-exercise-images',
            expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 180 },
            cacheableResponse: { statuses: [200] },
          },
        }],
        // Phone notifications ("plan updated"): handlers live in public/push-sw.js
        importScripts: ['push-sw.js']
      }
    })
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:4000',
      '/auth': 'http://localhost:4000',
      '/patients': 'http://localhost:4000',
      '/exercises': 'http://localhost:4000',
      '/programs': 'http://localhost:4000'
    }
  }
})
