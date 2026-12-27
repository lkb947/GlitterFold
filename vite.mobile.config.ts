import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { existsSync, readFileSync, renameSync } from 'node:fs'
import { resolve } from 'node:path'

const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8'))

function renameMobileHtml() {
  return {
    name: 'gf-mobile-rename-html',
    closeBundle() {
      const outDir = resolve(__dirname, 'dist/mobile')
      const from = resolve(outDir, 'mobile.html')
      const to = resolve(outDir, 'index.html')
      if (existsSync(from)) renameSync(from, to)
    }
  }
}

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  define: {
    __GF_APP_VERSION__: JSON.stringify(pkg.version)
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  plugins: [react(), renameMobileHtml()],
  build: {
    outDir: resolve(__dirname, 'dist/mobile'),
    emptyOutDir: true,
    rollupOptions: {
      input: resolve(__dirname, 'src/renderer/mobile.html')
    }
  }
})
