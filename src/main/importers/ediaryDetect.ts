import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import type { EdiaryDetectResult } from '../../shared/types'
import { getSetting } from '../db'

const MIN_VERSION = [4, 4, 4]

function parseVersion(raw: string | null | undefined): number[] | null {
  if (!raw) return null
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(raw)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)]
}

function versionAtLeast(v: number[] | null): boolean {
  if (!v) return false
  for (let i = 0; i < 3; i += 1) {
    if (v[i] > MIN_VERSION[i]) return true
    if (v[i] < MIN_VERSION[i]) return false
  }
  return true
}

function runPowerShell(command: string, timeout = 6000): Promise<string | null> {
  return new Promise((resolvePromise) => {
    try {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', command],
        { windowsHide: true, timeout },
        (err, stdout) => {
          if (err) resolvePromise(null)
          else resolvePromise(String(stdout || '').trim())
        }
      )
    } catch {
      resolvePromise(null)
    }
  })
}

const versionCache = new Map<string, string | null>()

export async function readExeVersion(exePath: string): Promise<string | null> {
  if (versionCache.has(exePath)) return versionCache.get(exePath) ?? null
  if (process.platform !== 'win32') {
    versionCache.set(exePath, null)
    return null
  }
  const escaped = exePath.replace(/'/g, "''")
  const out = await runPowerShell(`(Get-Item -LiteralPath '${escaped}').VersionInfo.FileVersion`, 8000)
  const version = out && /\d+\.\d+/.test(out) ? (out.split(/\s+/)[0] ?? null) : null
  versionCache.set(exePath, version)
  return version
}

let startMenuCache: string | null | undefined

async function resolveStartMenuExe(): Promise<string | null> {
  if (startMenuCache !== undefined) return startMenuCache
  if (process.platform !== 'win32') {
    startMenuCache = null
    return null
  }
  const lnks: string[] = []
  if (process.env.APPDATA) {
    lnks.push(join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'eDiary.lnk'))
  }
  if (process.env.ProgramData) {
    lnks.push(join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'eDiary.lnk'))
  }
  for (const lnk of lnks) {
    if (!existsSync(lnk)) continue
    const escaped = lnk.replace(/'/g, "''")
    const out = await runPowerShell(
      `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${escaped}'); Write-Output $s.TargetPath`,
      8000
    )
    const target = out ? out.split(/\r?\n/).map((l) => l.trim()).find(Boolean) : null
    if (target && existsSync(target)) {
      startMenuCache = target
      return target
    }
  }
  startMenuCache = null
  return null
}

async function candidateExePaths(): Promise<string[]> {
  const list: string[] = []
  const remembered = await getSetting('ediaryExePath')
  if (remembered) list.push(remembered)
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles
    const pf86 = process.env['ProgramFiles(x86)']
    const local = process.env.LOCALAPPDATA
    const roaming = process.env.APPDATA
    if (pf) list.push(join(pf, 'eDiary', 'eDiary.exe'))
    if (pf86) list.push(join(pf86, 'eDiary', 'eDiary.exe'))
    if (local) {
      list.push(join(local, 'Programs', 'eDiary', 'eDiary.exe'))
      list.push(join(local, 'eDiary', 'eDiary.exe'))
    }
    if (roaming) list.push(join(roaming, 'eDiary', 'eDiary.exe'))
  } else if (process.platform === 'darwin') {
    list.push('/Applications/eDiary.app/Contents/MacOS/eDiary')
  }
  const fromStartMenu = await resolveStartMenuExe()
  if (fromStartMenu) list.push(fromStartMenu)
  return [...new Set(list)].filter((p) => {
    try {
      return existsSync(p) && statSync(p).isFile()
    } catch {
      return false
    }
  })
}

export async function edfCandidatesForExe(exePath: string): Promise<string[]> {
  const dir = dirname(exePath)
  const found: string[] = []
  const cfg = join(dir, 'Config.ini')
  if (existsSync(cfg)) {
    try {
      const text = readFileSync(cfg, 'utf8').replace(/^\uFEFF/, '')
      let inFileList = false
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line) continue
        if (/^\[.+\]$/.test(line)) {
          inFileList = line.toLowerCase() === '[filelist]'
          continue
        }
        if (!inFileList) continue
        const m = /^FileList\s*=\s*(.+)$/i.exec(line)
        if (!m) continue
        for (const part of m[1].split(';')) {
          const rel = part.trim().replace(/^"|"$/g, '')
          if (!rel || !/\.edf$/i.test(rel)) continue
          const abs = resolve(dir, rel)
          if (existsSync(abs)) found.push(abs)
        }
      }
    } catch {
      // ignore unreadable config
    }
  }
  const dataDir = join(dir, 'Data')
  try {
    if (existsSync(dataDir) && statSync(dataDir).isDirectory()) {
      for (const name of readdirSync(dataDir)) {
        if (!/\.edf$/i.test(name)) continue
        const abs = join(dataDir, name)
        if (existsSync(abs)) found.push(abs)
      }
    }
  } catch {
    // ignore unreadable data dir
  }
  const rememberedEdf = await getSetting('ediaryEdfPath')
  if (rememberedEdf && existsSync(rememberedEdf)) found.push(rememberedEdf)
  return [...new Set(found)]
}

export async function detectEdiary(): Promise<EdiaryDetectResult> {
  const candidates = await candidateExePaths()
  if (!candidates.length) {
    return {
      available: false,
      supported: false,
      edfFiles: [],
      reason: '没有找到 eDiary，请点击「选择 eDiary 程序」指定 eDiary.exe（直连读取需要 4.4.4 及以上版本）'
    }
  }
  const exePath = candidates[0]
  const version = await readExeVersion(exePath)
  const edfFiles = await edfCandidatesForExe(exePath)
  if (version && versionAtLeast(parseVersion(version)) === false) {
    return {
      available: true,
      exePath,
      version,
      supported: false,
      edfFiles,
      reason: `检测到 eDiary ${version}；直连读取 .edf 需要 eDiary 4.4.4 及以上版本，可升级后重试，或改用导出文件导入`
    }
  }
  return { available: true, exePath, version: version ?? undefined, supported: true, edfFiles }
}
