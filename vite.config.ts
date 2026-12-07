import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'

const proxy = {
  '^/api/': {
    target: process.env.KRAB_API_PROXY_TARGET ?? 'http://localhost:3333',
    rewrite: (caminho: string) => caminho.slice('/api'.length),
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), vueDevTools()],
  preview: { proxy },
  server: {
    proxy,
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,key,p12,pfx,cer,der}',
        '.npmrc',
        '.yarnrc.yml',
        '**/.git/**',
        ...['server', 'supabase', 'docs', '.agents', '.aws', '.codex'].map((dir) =>
          fileURLToPath(new URL(`./${dir}/**`, import.meta.url)),
        ),
      ],
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
