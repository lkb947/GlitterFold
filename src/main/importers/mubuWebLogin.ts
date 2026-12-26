import { BrowserWindow } from 'electron'
import { MubuApi, MubuApiError, MubuSessionExpiredError, extractAccountName } from './mubuClient'
import type { MubuSession } from './mubuSession'

let webSession: MubuSession | null = null
let activeLogin: Promise<MubuSession | null> | null = null

export function getWebSession(): MubuSession | null {
  return webSession
}

export function clearWebSession(): void {
  webSession = null
}

const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/

function headerValue(headers: Record<string, string | string[]>, name: string): string | null {
  const target = name.toLowerCase()
  for (const [key, raw] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) continue
    const value = Array.isArray(raw) ? raw[0] : raw
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

function extractJwt(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const direct = value.trim()
  if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(direct) && direct.length > 30) return direct
  const m = value.match(JWT_RE)
  return m ? m[0] : null
}

/**
 * 打开幕布官方登录页，用户本人完成登录。应用只观察随后的 API 请求头
 * 或本地存储中已有的登录令牌，不接触账号密码。令牌仅保存在主进程内存中。
 */
export function openMubuWebLogin(parent: BrowserWindow | null): Promise<MubuSession | null> {
  if (activeLogin) return activeLogin
  activeLogin = new Promise<MubuSession | null>((resolve) => {
    let finished = false
    let lastTriedToken = ''
    let lastTriedAt = 0
    const loginWin = new BrowserWindow({
      width: 560,
      height: 780,
      minWidth: 420,
      minHeight: 560,
      title: '登录幕布（完成后自动返回）',
      parent: parent ?? undefined,
      modal: Boolean(parent),
      show: true,
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        partition: 'persist:mubu-login',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    })
    const loginSession = loginWin.webContents.session

    const cleanup = (): void => {
      try {
        loginSession.webRequest.onSendHeaders(null)
      } catch {
        // ignore
      }
      if (timer) clearInterval(timer)
      if (timeout) clearTimeout(timeout)
      try {
        if (!loginWin.isDestroyed()) loginWin.close()
      } catch {
        // ignore
      }
    }

    const finish = (session: MubuSession | null): void => {
      if (finished) return
      finished = true
      cleanup()
      if (session) webSession = session
      activeLogin = null
      resolve(session)
    }

    const tryCandidate = async (tokenRaw: string, userIdRaw?: string | null, source?: 'header' | 'storage'): Promise<void> => {
      if (finished) return
      const token = source === 'storage' ? extractJwt(tokenRaw) : tokenRaw
      if (!token || token.length < 24) return
      if (token === lastTriedToken && Date.now() - lastTriedAt < 4000) return
      lastTriedToken = token
      lastTriedAt = Date.now()
      const candidate: MubuSession = {
        userId: userIdRaw || '',
        token,
        displayName: '',
        authMode: 'web'
      }
      try {
        const api = new MubuApi(candidate)
        const account = await api.account()
        if (finished) return
        candidate.displayName = account.name || extractAccountName(account) || ''
        finish(candidate)
      } catch (err) {
        // 从已登录请求头里抓到的三段式 JWT，即使资料接口返回业务错误也视为已登录；
        // 明确失效（401/登录码）或网络异常则继续等待用户操作
        if (
          source === 'header' &&
          /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) &&
          err instanceof MubuApiError &&
          !(err instanceof MubuSessionExpiredError) &&
          err.code !== -1
        ) {
          if (!finished) finish(candidate)
        }
      }
    }

    loginSession.webRequest.onSendHeaders(
      { urls: ['https://api2.mubu.com/*', 'https://api.mubu.com/*'] },
      (details) => {
        if (finished) return
        const headers = details.requestHeaders as Record<string, string | string[]>
        const jwt = headerValue(headers, 'jwt-token') || headerValue(headers, 'authorization')
        const legacyToken = headerValue(headers, 'token')
        const userId = headerValue(headers, 'userid')
        if (jwt) {
          const cleaned = jwt.replace(/^Bearer\s+/i, '')
          void tryCandidate(cleaned, userId, 'header')
        } else if (legacyToken) {
          void tryCandidate(legacyToken, userId, 'header')
        }
      }
    )

    const scanStorage = async (): Promise<void> => {
      if (finished || loginWin.isDestroyed()) return
      try {
        const entries = (await loginWin.webContents.executeJavaScript(
          `(() => { const out = {}; try { for (let i = 0; i < localStorage.length; i += 1) { const k = localStorage.key(i); if (k && /jwt|token|session|userid/i.test(k)) out[k] = localStorage.getItem(k) || ''; } } catch (e) {} return out; })()`
        )) as Record<string, string>
        if (!entries || typeof entries !== 'object') return
        let userId = ''
        for (const [k, v] of Object.entries(entries)) {
          if (/^user_?id$/i.test(k) && typeof v === 'string' && /^\d+$/.test(v.trim())) userId = v.trim()
        }
        for (const [, v] of Object.entries(entries)) {
          const token = extractJwt(v)
          if (token) {
            void tryCandidate(token, userId, 'storage')
            break
          }
        }
      } catch {
        // 页面切换或 CSP 限制时忽略，继续等待
      }
      try {
        const cookies = await loginSession.cookies.get({ url: 'https://mubu.com' })
        for (const cookie of cookies) {
          if (!/jwt|token|session/i.test(cookie.name)) continue
          const token = extractJwt(cookie.value)
          if (token) {
            void tryCandidate(token, '', 'storage')
            break
          }
        }
      } catch {
        // ignore
      }
    }

    const timer = setInterval(() => {
      void scanStorage()
    }, 1800)
    const timeout = setTimeout(() => {
      finish(null)
    }, 8 * 60 * 1000)

    loginWin.webContents.on('did-finish-load', () => {
      setTimeout(() => void scanStorage(), 600)
    })
    loginWin.webContents.on('did-navigate-in-page', () => {
      setTimeout(() => void scanStorage(), 800)
    })
    loginWin.on('closed', () => {
      if (!finished) {
        finished = true
        try {
          loginSession.webRequest.onSendHeaders(null)
        } catch {
          // ignore
        }
        clearInterval(timer)
        clearTimeout(timeout)
        activeLogin = null
        resolve(null)
      }
    })

    void loginWin.loadURL('https://mubu.com/login?next=%2Fapp').catch(() => {
      finish(null)
    })
  })
  return activeLogin
}
