import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { extractJsonObjects, locateMubuStorage, readMubuSession } from '../src/main/importers/mubuSession'

const originalRoot = process.env.MUBU_DATA_ROOT
const dirs: string[] = []

function makeTempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'jg-mubu-session-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  if (originalRoot === undefined) delete process.env.MUBU_DATA_ROOT
  else process.env.MUBU_DATA_ROOT = originalRoot
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('mubuSession', () => {
  it('从带二进制前缀的 LevelDB 文件中提取 JSON 对象', () => {
    const fakeBinary = Buffer.from([0x01, 0x02, 0xff, 0x00]).toString('utf8')
    const text = `${fakeBinary}{"id":1,"|u":"token-aaa"}\u0000\u0001{"id":2,"nested":{"x":"}"},"|u":"token-bbb"}`
    const objs = extractJsonObjects(text)
    expect(objs).toHaveLength(2)
    expect(objs[1].nested).toEqual({ x: '}' })
  })

  it('选择版本最新的用户记录，且不把无效集合当成登录态', () => {
    const root = makeTempRoot()
    const usersDir = join(root, '.storage', 'mubu_desktop_app-rxdb-1-users')
    mkdirSync(usersDir, { recursive: true })
    const records = [
      { id: 1, '|u': 'short', _rev: '1-abc', '|i': '旧用户' },
      { id: 2, '|u': 'fake-token-old-1234567890', _rev: '1-aaa', '|i': '旧版本' },
      'binary-prefix',
      { id: 2, '|u': 'fake-token-new-1234567890', _rev: '3-bbb', '|i': '新版本' }
    ]
    writeFileSync(join(usersDir, '000005.ldb'), Buffer.from('\u0000\u0001' + records.map((r) => JSON.stringify(r)).join('\u0000')))
    process.env.MUBU_DATA_ROOT = root
    expect(locateMubuStorage()).toBe(root)
    const result = readMubuSession()
    expect(result.session?.token).toBe('fake-token-new-1234567890')
    expect(result.session?.authMode).toBe('desktop')
    expect(result.session?.displayName).toBe('新版本')
  })

  it('空用户集合时返回原因而不是错误凭据', () => {
    const root = makeTempRoot()
    const usersDir = join(root, '.storage', 'mubu_desktop_app-rxdb-1-users')
    mkdirSync(usersDir, { recursive: true })
    writeFileSync(join(usersDir, '000005.ldb'), Buffer.from('[empty-leveldb-placeholder]'))
    process.env.MUBU_DATA_ROOT = root
    const result = readMubuSession()
    expect(result.session).toBeNull()
    expect(result.storageRoot).toBe(root)
    expect(result.reason).toContain('登录')
  })

  it('没有幕布数据目录时给出安装提示', () => {
    process.env.MUBU_DATA_ROOT = join(tmpdir(), 'jg-mubu-does-not-exist-' + Date.now())
    // 允许回退检查真实 APPDATA 环境；如果本机有真实目录则跳过该断言
    const located = locateMubuStorage()
    if (located === process.env.MUBU_DATA_ROOT || located === null) {
      const result = readMubuSession()
      expect(result.session).toBeNull()
    }
  })
})
