/// <reference types="vitest/config" />
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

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
            remoteBindings: enableRemoteAi,
            config: enableRemoteAi
              ? {
                  ai: { binding: 'AI', remote: true },
                  vars: { AI_INFERENCE_ENABLED: 'true' },
                }
              : undefined,
          })
        : []),
    ],
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts', 'worker/**/*.test.ts', 'shared/**/*.test.ts'],
    },
  }
})
