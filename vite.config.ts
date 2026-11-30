/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ command, isPreview }) => ({
  plugins: [react()],
  define: command === 'serve' && !isPreview ? {
    'import.meta.env.VITE_API_URL': JSON.stringify('http://localhost:5050/api'),
    'import.meta.env.VITE_GAMES_REALTIME_URL': JSON.stringify('ws://localhost:5290'),
  } : {},
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}))
