import { defineConfig, configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },

  test: {
    // Keep worker creation predictable on CI runners and smaller developer
    // machines; the default can spawn more workers than this suite benefits from.
    maxWorkers: 1,
    exclude: [
      ...configDefaults.exclude,
      '**/e2e/**',
    ],
  },
})
