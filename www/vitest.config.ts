import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ['src/**/*.{test,spec}.{ts,tsx}', 'worker/**/*.test.ts'],
      exclude: ['node_modules/**', 'dist/**', 'e2e/**'],
      environment: 'happy-dom',
    },
  })
)
