import type { GlitterFoldApi } from '@shared/types'

declare global {
  interface Window {
    glitterfold: GlitterFoldApi
  }
}

export {}
