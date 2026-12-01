/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ command, isPreview }) => ({
  plugins: [react()],
  define: command === 'serve' && !isPreview ? {
    'import.meta.env.VITE_API_URL': JSON.stringify('http://localhost:5050/api'),
  } : {},
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}))
