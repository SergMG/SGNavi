import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  // Для GitHub Pages (project site) сборка идёт на подпуть /SGNavi/.
  // Локально и на корневых хостингах base = '/'.
  const base = process.env.PAGES_BASE || '/';

  return {
    base,
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icons/*.png'],
        manifest: {
          name: 'Карты + заправки',
          short_name: 'Карты',
          description: 'Маршруты и заправки на картах Яндекса',
          lang: 'ru',
          theme_color: '#ffcc00',
          background_color: '#111111',
          display: 'standalone',
          start_url: base,
          scope: base,
          icons: [
            { src: `${base}icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
            { src: `${base}icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
            { src: `${base}icons/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      }),
    ],
    optimizeDeps: {
      exclude: [
        '@maps/core',
        '@maps/config',
        '@maps/storage',
        '@maps/geolocation',
        '@maps/maps',
        '@maps/routing',
        '@maps/stations',
        '@maps/fuel-types',
        '@maps/fuel-source-osm',
      '@maps/georoute',
      '@maps/fuel-polling',
      '@maps/places',
    ],
    },
  };
});
