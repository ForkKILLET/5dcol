import path from 'node:path'
import vue from '@vitejs/plugin-vue'
import yaml from '@modyfi/vite-plugin-yaml'
import { defineConfig } from 'vite'

const dirname = import.meta.dirname

export default defineConfig({
  base: './',
  plugins: [vue(), yaml()],
  resolve: {
    alias: {
      '@': path.resolve(dirname, 'src'),
      '@5dcol/core/fiveDPGN': path.resolve(dirname, '../core/src/fiveDPGN.ts'),
      '@5dcol/core/fiveDUCI': path.resolve(dirname, '../core/src/fiveDUCI.ts'),
      '@5dcol/core': path.resolve(dirname, '../core/src'),
      '@5dcol/shared': path.resolve(dirname, '../shared/src'),
      '@5dcol/shared/protocol': path.resolve(dirname, '../shared/src/protocol.ts'),
      '@5dcol/shared/studyDocument': path.resolve(dirname, '../shared/src/studyDocument.ts'),
      '@comp': path.resolve(dirname, 'src/components'),
      '@engine': path.resolve(dirname, 'src/engine'),
    },
  },
  server: {
    port: 5160
  },
})
