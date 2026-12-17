import type { BackendApi } from '../../shared/types'
import { createMockBackend } from './mock/mockBackend'

/** Electron 中由预加载脚本注入；浏览器预览时自动使用模拟 NAS。 */
export const backend: BackendApi = window.ancang ?? createMockBackend()

export const isBrowserPreview = !window.ancang
