import type { RunStatus, SyncMode } from '../../../shared/types'

export function formatBytes(bytes: number, digits?: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  const fixed = digits ?? (index === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2)
  return `${value.toFixed(fixed)} ${units[index]}`
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s'
  return `${formatBytes(bytesPerSec)}/s`
}

const timeFormatter = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
})

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
})

export function formatTime(timestamp: number): string {
  return timeFormatter.format(timestamp)
}

export function formatDateTime(timestamp: number): string {
  return dateTimeFormatter.format(timestamp)
}

/** 文件列表中使用的日期：跨年时补全年份，避免误读。 */
export function formatFileDate(timestamp: number): string {
  const date = new Date(timestamp)
  const now = new Date()
  return new Intl.DateTimeFormat('zh-CN', {
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(timestamp)
}

export function formatRelative(timestamp?: number): string {
  if (!timestamp) return '从未运行'
  const diff = Date.now() - timestamp
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  return formatDateTime(timestamp)
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return '< 1 秒'
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`
}

export function formatDayLabel(timestamp: number): string {
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(timestamp)
}

export function formatLongDate(timestamp: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long'
  }).format(timestamp)
}

export function basename(input: string): string {
  const cleaned = input.replace(/[\\/]+$/, '')
  const index = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'))
  const name = index >= 0 ? cleaned.slice(index + 1) : cleaned
  return name || input
}

export function sourceAlias(sourcePath: string, existing: string[] = []): string {
  const cleaned = sourcePath.replace(/[\\/]+$/, '')
  let name = basename(cleaned)
  if (!name || name === '/' || name === '\\') {
    const drive = /^([A-Za-z]):/.exec(sourcePath)
    name = drive ? `${drive[1].toUpperCase()} 盘` : '本机根目录'
  }
  if (/^[A-Za-z]:$/.test(name)) {
    name = `${name[0].toUpperCase()} 盘`
  }
  name = name.replace(/[<>:"|?*]/g, '').trim() || '同步源'
  let alias = name
  let index = 2
  while (existing.includes(alias)) {
    alias = `${name} (${index})`
    index += 1
  }
  return alias
}

export function joinRemotePath(...parts: string[]): string {
  const joined = parts
    .filter(Boolean)
    .join('/')
    .replace(/\/+/g, '/')
  return joined.startsWith('/') ? joined : `/${joined}`
}

export function pathSegments(path: string): Array<{ name: string; path: string }> {
  const parts = path.split('/').filter(Boolean)
  const segments = [{ name: '根目录', path: '/' }]
  let current = ''
  for (const part of parts) {
    current += `/${part}`
    segments.push({ name: part, path: current })
  }
  return segments
}

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  running: '运行中',
  success: '完成',
  partial: '部分失败',
  failed: '失败',
  cancelled: '已停止'
}

export const MODE_SHORT: Record<SyncMode, string> = {
  'sync-only': '仅同步',
  'delete-follow': '删除跟随',
  'grace-delete': '稳态删除'
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
