/** NAS 虚拟路径（始终以 / 开头）与本机路径之间的转换工具。 */

export function normalizeRemotePath(input: string): string {
  const raw = (input || '/').replace(/\\/g, '/')
  const parts: string[] = []
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      parts.pop()
      continue
    }
    parts.push(part)
  }
  return '/' + parts.join('/')
}

export function joinRemote(...parts: string[]): string {
  return normalizeRemotePath(parts.filter(Boolean).join('/'))
}

export function parentRemote(path: string): string {
  const normalized = normalizeRemotePath(path)
  if (normalized === '/') return '/'
  const parts = normalized.slice(1).split('/')
  parts.pop()
  return '/' + parts.join('/')
}

export function remoteBaseName(path: string): string {
  const normalized = normalizeRemotePath(path)
  if (normalized === '/') return '/'
  return normalized.slice(normalized.lastIndexOf('/') + 1)
}

/** 取本机路径最后一段，同时兼容 Windows 与 POSIX 分隔符。 */
export function localBaseName(input: string): string {
  const cleaned = input.replace(/[\\/]+$/, '')
  if (!cleaned) return input
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'))
  return cleaned.slice(idx + 1)
}

/** 生成适合作为 NAS 目录名的同步源别名。 */
export function sourceAlias(sourcePath: string, used: Set<string>): string {
  const cleaned = sourcePath.replace(/[\\/]+$/, '')
  let name = localBaseName(cleaned)
  if (!name || name === '/' || name === '\\') {
    const drive = /^([A-Za-z]):/.exec(sourcePath)
    name = drive ? `${drive[1].toUpperCase()} 盘` : '本机根目录'
  }
  if (/^[A-Za-z]:$/.test(name)) {
    name = `${name[0].toUpperCase()} 盘`
  }
  name = name.replace(/[<>:"|?*\u0000-\u001f]/g, '').trim()
  if (!name) name = '同步源'
  let alias = name
  let n = 2
  while (used.has(alias)) {
    alias = `${name} (${n})`
    n += 1
  }
  used.add(alias)
  return alias
}

/** 为任务的同步源分配别名，并尽量沿用已有映射，保证 NAS 路径稳定。 */
export function assignSourceAliases(
  sources: string[],
  previous?: Record<string, string>
): Record<string, string> {
  const used = new Set<string>()
  const result: Record<string, string> = {}
  for (const source of sources) {
    let alias = previous?.[source]?.trim()
    if (!alias) {
      // 传入副本，避免 sourceAlias 提前占用别名后又被加后缀
      alias = sourceAlias(source, new Set(used))
    }
    let candidate = alias
    let index = 2
    while (used.has(candidate)) {
      candidate = `${alias} (${index})`
      index += 1
    }
    used.add(candidate)
    result[source] = candidate
  }
  return result
}

/** 判断 child 是否位于 parent 之内（含自身）。 */
export function isInsidePath(child: string, parent: string): boolean {
  const fold = (value: string): string =>
    process.platform === 'win32' ? value.toLowerCase() : value
  const c = fold(child.replace(/[\\/]+$/, ''))
  const p = fold(parent.replace(/[\\/]+$/, ''))
  if (c === p) return true
  return c.startsWith(p + '\\') || c.startsWith(p + '/')
}

export function toPosixRelative(relative: string): string {
  return relative.split('\\').join('/')
}
