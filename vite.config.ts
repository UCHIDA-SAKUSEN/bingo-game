import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import devServer from '@hono/vite-dev-server'

export default defineConfig({
  plugins: [
    react(),
    // 開発中は /api/* だけを Hono が処理し、それ以外は Vite (React) に渡す
    devServer({
      entry: 'src/server/app.ts',
      exclude: [/^(?!\/api(\/|$)).*/],
      injectClientScript: false,
    }),
  ],
  build: { outDir: 'dist' },
})
