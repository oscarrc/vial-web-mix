import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      injectRegister: 'script-defer',
      scope: './',
      manifest: {
        id: './',
        name: 'MIX Configurator',
        short_name: 'MIX',
        description: 'Configure and test your wired MIX keyboard and trackpad over USB, including offline.',
        start_url: './',
        scope: './',
        display: 'standalone',
        theme_color: '#0c0c0d',
        background_color: '#0c0c0d',
        icons: [
          { src: 'pwa/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
        screenshots: [
          { src: 'pwa/keymap-wide.png', sizes: '1280x720', type: 'image/png', form_factor: 'wide', label: 'Edit the MIX keyboard layout' },
          { src: 'pwa/trackpad-wide.png', sizes: '1280x720', type: 'image/png', form_factor: 'wide', label: 'Configure and preview trackpad zones' },
          { src: 'pwa/keymap-narrow.png', sizes: '390x844', type: 'image/png', form_factor: 'narrow', label: 'MIX keyboard layout on a narrow screen' },
        ],
      },
      workbox: {
        clientsClaim: true,
        globPatterns: ['**/*.{html,js,css,woff,woff2,wasm,png,webmanifest}'],
      },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
})
