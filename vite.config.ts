/// <reference types="vitest/config" />
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { applyDevAiRemoteBindingOverrides } from './shared/devAiRemoteBindings.ts'

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  const enableRemoteAi =
    command === 'serve' && !process.env.VITEST && process.env.CLOUDFLARE_REMOTE_AI === 'true'
  const defaultChatServiceMode = command === 'build' || enableRemoteAi ? 'api' : 'mock'
  const chatServiceMode =
    process.env.VITE_CHAT_SERVICE_MODE === 'api' || process.env.VITE_CHAT_SERVICE_MODE === 'mock'
      ? process.env.VITE_CHAT_SERVICE_MODE
      : defaultChatServiceMode

  return {
    define: !process.env.VITEST
      ? {
          'import.meta.env.VITE_CHAT_SERVICE_MODE': JSON.stringify(chatServiceMode),
        }
      : undefined,
    plugins: [
      react(),
      tailwindcss(),
      ...(!process.env.VITEST
        ? cloudflare({
            // Default `npm run dev` stays offline. `npm run dev:ai` opts into remote AI + Vectorize.
            // D1 remains local (wrangler.jsonc remote:false is preserved).
            //
            // Important: programmatic `config` object merges use defu, which *concatenates*
            // arrays. Returning a new `vectorize: [{ remote: true }]` left the original
            // non-remote binding in place and caused runtime QUERY_FAILED. Mutate in place.
            remoteBindings: enableRemoteAi,
            config: enableRemoteAi
              ? (userConfig) => {
                  applyDevAiRemoteBindingOverrides(userConfig)
                  // In-place edit only — do not return a merge object (would re-concatenate arrays).
                }
              : undefined,
          })
        : []),
    ],
    test: {
      environment: 'node',
      include: [
        'src/**/*.test.ts',
        'worker/**/*.test.ts',
        'shared/**/*.test.ts',
        'scripts/rag/**/*.test.ts',
        'scripts/eval/**/*.test.ts',
      ],
    },
  }
})
