/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CHAT_SERVICE_MODE?: 'mock' | 'api' | string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
