import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface MubuSession {
  userId: string
  token: string
  displayName: string
  authMode: 'desktop' | 'web'
}

export interface SessionReadResult {
  session: MubuSession | null
  storageRoot: string | null
  reason: string | null
}

function candidateRoots(): string[] {
  const roots: string[] = []
  if (process.env.MUBU_DATA_ROOT) roots.push(process.env.MUBU_DATA_ROOT)
  const appData = process.env.APPDATA
  if (appData) roots.push(join(appData, 'Mubu', 'mubu_app_data', 'mubu_data'))
  roots.push(join(homedir(), 'AppData', 'Roaming', 'Mubu', 'mubu_app_data', 'mubu_data'))
  return [...new Set(roots)]
}

export function locateMubuStorage(): string | null {
  for (const root of candidateRoots()) {
    try {
      if (existsSync(join(root, '.storage'))) return root
    } catch {
      // ignore unreadable candidates
    }
  }
  return null
}

function collectFiles(dir: string, acc: string[], depth = 0): void {
  if (depth > 2) return
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const entry of entries) {
    const full = join(dir, entry)
    let stat
    try {
      stat = statSync(full)
    } catch {
      continue
    }
    if (stat.isDirectory()) collectFiles(full, acc, depth + 1)
    else if (/\.(ldb|log)$/i.test(entry)) acc.push(full)
  }
}

/**
 * 从 LevelDB/RXDB 的原始文件里提取 JSON 对象。LevelDB 文件混有二进制前缀，
 * 因此逐个定位 `{"` 并按括号配对截取、再 JSON.parse，失败则继续向后尝试。
 */
export function extractJsonObjects(text: string, limit = 2000): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = []
  let cursor = 0
  while (cursor < text.length && found.length < limit) {
    const start = text.indexOf('{"', cursor)
    if (start === -1) break
    let depth = 0
    let inString = false
    let escaped = false
    let end = -1
    const maxEnd = Math.min(text.length, start + 4_000_000)
    for (let i = start; i < maxEnd; i += 1) {
      const ch = text[i]
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') inString = true
      else if (ch === '{') depth += 1
      else if (ch === '}') {
        depth -= 1
        if (depth === 0) {
          end = i
          break
        }
      }
    }
    if (end === -1) {
      cursor = start + 2
      continue
    }
    const candidate = text.slice(start, end + 1)
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        found.push(parsed as Record<string, unknown>)
      }
    } catch {
      // 不是完整 JSON，继续从后面找
    }
    cursor = end + 1
  }
  return found
}

function revisionGeneration(rev: unknown): number {
  if (typeof rev !== 'string') return 0
  const m = rev.match(/^(\d+)-/)
  return m ? Number(m[1]) : 0
}

function numeric(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function readMubuSession(): SessionReadResult {
  const storageRoot = locateMubuStorage()
  if (!storageRoot) {
    return {
      session: null,
      storageRoot: null,
      reason: '没有找到本机幕布桌面端数据，请先安装并登录幕布桌面端'
    }
  }
  const storageDir = join(storageRoot, '.storage')
  let entries: string[] = []
  try {
    entries = readdirSync(storageDir)
  } catch {
    return { session: null, storageRoot, reason: '无法读取幕布本地数据目录' }
  }
  const userDirs = entries.filter((name) => /users/i.test(name)).map((name) => join(storageDir, name))
  const files: string[] = []
  for (const dir of userDirs) collectFiles(dir, files)
  if (!files.length) {
    return { session: null, storageRoot, reason: '没有找到幕布登录记录，请打开幕布桌面端登录后重试' }
  }

  const records: { userId: string; token: string; name: string; rev: number; updated: number }[] = []
  for (const file of files) {
    let text: string
    try {
      text = readFileSync(file).toString('utf8')
    } catch {
      continue
    }
    for (const obj of extractJsonObjects(text)) {
      const id = obj.id
      const token = obj['|u']
      if ((typeof id === 'string' || typeof id === 'number') && typeof token === 'string' && token.length > 10) {
        const nameRaw = obj['|i'] ?? obj['|q'] ?? obj['|n'] ?? ''
        records.push({
          userId: String(id),
          token,
          name: typeof nameRaw === 'string' ? nameRaw : String(nameRaw),
          rev: revisionGeneration(obj._rev ?? obj.rev),
          updated: Math.max(numeric(obj['|h']), numeric(obj['|f']), numeric(obj['|g']))
        })
      }
    }
  }
  records.sort((a, b) => b.rev - a.rev || b.updated - a.updated)
  const active = records[0]
  if (!active) {
    return { session: null, storageRoot, reason: '没有找到有效的幕布登录记录，请打开幕布桌面端登录后重试' }
  }
  return {
    session: { userId: active.userId, token: active.token, displayName: active.name || '', authMode: 'desktop' },
    storageRoot,
    reason: null
  }
}
