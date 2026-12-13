import { defineConfig, configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const sensitiveFileGuard = {
  name: 'sensitive-file-guard',
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const pathname = decodeURIComponent((request.url || '/').split('?')[0]);
      const isSensitive =
        pathname.includes('/.git/') ||
        pathname.endsWith('/.gitignore') ||
        pathname.endsWith('/.env') ||
        pathname.includes('/.env.') ||
        pathname.endsWith('/package.json') ||
        pathname.endsWith('/package-lock.json') ||
        /\/vite\.config\.[^/]+$/.test(pathname);

      if (isSensitive) {
        response.statusCode = 403;
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        response.end('Forbidden');
        return;
      }

      next();
    });
  },
  configurePreviewServer(server) {
    server.middlewares.use((request, response, next) => {
      const pathname = decodeURIComponent((request.url || '/').split('?')[0]);
      const isSensitive =
        pathname.includes('/.git/') ||
        pathname.endsWith('/.gitignore') ||
        pathname.endsWith('/.env') ||
        pathname.includes('/.env.') ||
        pathname.endsWith('/package.json') ||
        pathname.endsWith('/package-lock.json') ||
        /\/vite\.config\.[^/]+$/.test(pathname);

      if (isSensitive) {
        response.statusCode = 403;
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        response.end('Forbidden');
        return;
      }

      next();
    });
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), sensitiveFileGuard],
  server: {
    host: '127.0.0.1',
    strictPort: true,
    fs: {
      strict: true,
      deny: [
        '**/.git/**',
        '**/.gitignore',
        '**/.env',
        '**/.env.*',
        '**/package.json',
        '**/package-lock.json',
        '**/vite.config.*',
      ],
    },
  },
  preview: {
    host: '127.0.0.1',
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
