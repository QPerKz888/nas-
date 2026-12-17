import type { BackendApi } from '../../shared/types'

declare global {
  interface Window {
    ancang?: BackendApi
  }
}

export {}
