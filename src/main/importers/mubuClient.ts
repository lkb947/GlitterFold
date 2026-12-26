import type { MubuSession } from './mubuSession'

export const DEFAULT_MUBU_API_BASE = 'https://api2.mubu.com/v3/api'

export class MubuSessionExpiredError extends Error {
  constructor() {
    super('幕布登录态已失效，请重新登录幕布后再试')
    this.name = 'MubuSessionExpiredError'
  }
}

export class MubuApiError extends Error {
  code: number
  constructor(code: number, message?: string) {
    super(message || `幕布接口返回错误（code=${code}）`)
    this.name = 'MubuApiError'
    this.code = code
  }
}

export interface MubuFolderItem {
  id: string
  name: string
  parentId: string
  deleted?: boolean
}

export interface MubuDocItem {
  id: string
  name: string
  parentId: string
  deleted?: boolean
  encrypted?: boolean
  version?: number
}

export interface MubuDocumentPayload {
  name?: string
  definition?: unknown
  baseVersion?: number
  [key: string]: unknown
}

export function extractAccountName(data: unknown): string {
  if (!data || typeof data !== 'object') return ''
  const root = data as Record<string, any>
  const user = root.user && typeof root.user === 'object' ? root.user : root
  const candidates = [user.nickname, user.name, user.username, root.nickname, root.name]
  const found = candidates.find((v) => typeof v === 'string' && v.trim())
  return found ? String(found).trim() : ''
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class MubuApi {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch

  constructor(
    private readonly session: MubuSession,
    options?: { baseUrl?: string; fetchImpl?: typeof fetch }
  ) {
    const envOverride = process.env.GF_MUBU_API_BASE
    const localOverride =
      envOverride && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(envOverride) ? envOverride : null
    this.baseUrl = (options?.baseUrl ?? localOverride ?? DEFAULT_MUBU_API_BASE).replace(/\/$/, '')
    this.fetchImpl = options?.fetchImpl ?? fetch
    if (!/^https:\/\//i.test(this.baseUrl) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(this.baseUrl)) {
      throw new Error('幕布接口必须使用 HTTPS')
    }
  }

  private headers(): Record<string, string> {
    if (this.session.authMode === 'web') {
      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
        'Jwt-Token': this.session.token,
        'Content-Type': 'application/json;charset=UTF-8',
        Origin: 'https://mubu.com',
        Referer: 'https://mubu.com/'
      }
      if (this.session.userId) headers.userId = this.session.userId
      return headers
    }
    return {
      'mubu-desktop': 'true',
      platform: 'windows',
      'platform-version': '10.0.26100',
      'User-Agent': 'windows Mubu Electron',
      token: this.session.token,
      userId: this.session.userId,
      'Content-Type': 'application/json;charset=UTF-8',
      Origin: 'https://mubu.com',
      Referer: 'https://mubu.com/'
    }
  }

  private async post(endpoint: string, body: Record<string, unknown>, retries = 3): Promise<unknown> {
    const url = `${this.baseUrl}${endpoint}`
    let lastError: unknown = null
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      let response: Response
      try {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 25_000)
        try {
          response = await this.fetchImpl(url, {
            method: 'POST',
            headers: this.headers(),
            body: JSON.stringify(body),
            signal: controller.signal
          })
        } finally {
          clearTimeout(timer)
        }
      } catch (err) {
        lastError = err
        if (attempt < retries) {
          await sleep(500 * 2 ** attempt)
          continue
        }
        break
      }

      if (response.status === 401 || response.status === 403) throw new MubuSessionExpiredError()
      if (response.status === 429 || response.status >= 500) {
        lastError = new MubuApiError(response.status, `幕布接口暂时不可用（HTTP ${response.status}）`)
        if (attempt < retries) {
          await sleep(800 * 2 ** attempt)
          continue
        }
        break
      }
      if (!response.ok) {
        throw new MubuApiError(response.status, `幕布接口请求失败（HTTP ${response.status}）`)
      }
      let payload: any
      try {
        payload = await response.json()
      } catch {
        throw new MubuApiError(0, '幕布接口返回了无法解析的内容')
      }
      const code = Number(payload?.code)
      if (code === 0) return payload?.data
      // 幕布常见登录失效码；不把响应原文带进错误里，避免泄露账号信息
      if ([401, 403, 1001, 1002, 1003, 1004, 1005, 1006].includes(code)) {
        throw new MubuSessionExpiredError()
      }
      throw new MubuApiError(code, `幕布接口返回错误（code=${Number.isFinite(code) ? code : 'unknown'}）`)
    }
    if (lastError instanceof MubuSessionExpiredError) throw lastError
    if (lastError instanceof MubuApiError) throw lastError
    throw new MubuApiError(-1, '连接幕布服务失败，请检查网络后重试')
  }

  async account(): Promise<{ name: string }> {
    if (this.session.authMode === 'web') {
      try {
        const data = await this.post('/user/profile', {}, 0)
        return { name: extractAccountName(data) }
      } catch (err) {
        if (err instanceof MubuSessionExpiredError) throw err
      }
    }
    const data = await this.post('/user/info', { enhance: true }, 0)
    return { name: extractAccountName(data) }
  }

  async listFolder(folderId: string): Promise<{ folders: MubuFolderItem[]; documents: MubuDocItem[] }> {
    const data = (await this.post('/list/get', { folderId }, 2)) as any
    if (!data || typeof data !== 'object') return { folders: [], documents: [] }
    const foldersRaw = Array.isArray(data.folders) ? data.folders : []
    const docsRaw = Array.isArray(data.documents) ? data.documents : Array.isArray(data.docs) ? data.docs : []
    const folders: MubuFolderItem[] = foldersRaw
      .filter((f: any) => f && !f.deleted && f.id != null)
      .map((f: any) => ({
        id: String(f.id),
        name: String(f.name ?? '未命名文件夹'),
        parentId: String(f.folderId ?? folderId)
      }))
    const documents: MubuDocItem[] = docsRaw
      .filter((d: any) => d && !d.deleted && d.id != null)
      .map((d: any) => ({
        id: String(d.id),
        name: String(d.name ?? '未命名文档'),
        parentId: String(d.folderId ?? folderId),
        encrypted: Boolean(d.encrypted),
        version: typeof d.version === 'number' ? d.version : typeof d.metaVersion === 'number' ? d.metaVersion : undefined
      }))
    return { folders, documents }
  }

  async getDocument(docId: string): Promise<MubuDocumentPayload> {
    let data: any
    if (this.session.authMode === 'web') {
      try {
        data = await this.post('/document/edit/get', { docId, password: '', isFromDocDir: true }, 2)
      } catch (err) {
        if (err instanceof MubuSessionExpiredError) throw err
        // 兜底：部分文档可通过只读接口获取
        data = await this.post('/document/get', { docId }, 2)
      }
    } else {
      data = await this.post('/document/get', { docId }, 2)
    }
    if (!data || typeof data !== 'object') throw new MubuApiError(-1, '幕布文档内容为空')
    let definition = data.definition
    if (typeof definition === 'string') {
      try {
        definition = JSON.parse(definition)
      } catch {
        throw new MubuApiError(-1, '幕布文档内容解析失败')
      }
    }
    return {
      name: typeof data.name === 'string' ? data.name : undefined,
      definition,
      baseVersion: typeof data.baseVersion === 'number' ? data.baseVersion : data.version,
      directory: data.directory
    }
  }
}
