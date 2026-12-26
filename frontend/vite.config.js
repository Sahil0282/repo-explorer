import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { PATH } from './src/lib/base.js'

// https://vite.dev/config/
export default defineConfig(({ command, isPreview }) => ({
  plugins: [react()],
  // The build lives in a folder named after its path on sahildhawane.in, so the
  // same files work there and at the project's own address (see vercel.json).
  // While developing, it stays at the root.
  base: command === 'build' || isPreview ? `${PATH}/` : '/',
  build: { outDir: `dist${PATH}`, emptyOutDir: true },
}))
