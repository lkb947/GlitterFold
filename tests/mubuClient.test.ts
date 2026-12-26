import { describe, expect, it } from 'vitest'
import { MubuApi, MubuSessionExpiredError, extractAccountName } from '../src/main/importers/mubuClient'
import type { MubuSession } from '../src/main/importers/mubuSession'

const desktopSession: MubuSession = { userId: '100', token: 'desktop-token-1234567890', displayName: '', authMode: 'desktop' }
const webSession: MubuSession = { userId: '', token: 'web.jwt.token-value-1234567890', displayName: '', authMode: 'web' }

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('MubuApi', () => {
  it('桌面端登录态使用桌面请求头与文档接口', async () => {
    const calls: { url: string; headers: Record<string, string>; body: any }[] = []
    const fetchImpl = (async (url: any, init: any) => {
      const body = JSON.parse(init.body)
      calls.push({ url: String(url), headers: init.headers, body })
      if (String(url).endsWith('/document/get')) {
        return jsonResponse({ code: 0, data: { name: '文档', baseVersion: 3, definition: JSON.stringify({ nodes: [] }) } })
      }
      if (String(url).endsWith('/list/get')) {
        return jsonResponse({
          code: 0,
          data: {
            folders: [{ id: 'f1', name: '文件夹', folderId: '0' }, { id: 'f2', name: '已删除', folderId: '0', deleted: true }],
            documents: [{ id: 'd1', name: '文档一', folderId: 'f1', metaVersion: 5 }, { id: 'd2', name: 'x', deleted: true }]
          }
        })
      }
      return jsonResponse({ code: 0, data: { user: { name: '幕布用户' } } })
    }) as unknown as typeof fetch

    const api = new MubuApi(desktopSession, { fetchImpl })
    expect(await api.account()).toEqual({ name: '幕布用户' })
    expect(calls[0].headers.token).toBe(desktopSession.token)
    expect(calls[0].headers.userId).toBe('100')
    expect(calls[0].headers['mubu-desktop']).toBe('true')
    expect(calls[0].url).toBe('https://api2.mubu.com/v3/api/user/info')

    const list = await api.listFolder('0')
    expect(list.folders.map((f) => f.id)).toEqual(['f1'])
    expect(list.documents).toHaveLength(1)
    expect(list.documents[0]).toMatchObject({ id: 'd1', version: 5 })

    const doc = await api.getDocument('d1')
    expect(doc.name).toBe('文档')
    expect(doc.baseVersion).toBe(3)
    expect(calls[calls.length - 1].url).toMatch(/\/document\/get$/)
  })

  it('网页端登录态使用 Jwt-Token，并优先走网页端读取接口', async () => {
    const calls: { url: string; headers: Record<string, string>; body: any }[] = []
    const fetchImpl = (async (url: any, init: any) => {
      calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) })
      if (String(url).endsWith('/user/profile')) {
        return jsonResponse({ code: 0, data: { name: '网页用户' } })
      }
      if (String(url).endsWith('/document/edit/get')) {
        return jsonResponse({ code: 0, data: { name: '网页文档', definition: { nodes: [] } } })
      }
      return jsonResponse({ code: 17, data: null })
    }) as unknown as typeof fetch

    const api = new MubuApi(webSession, { fetchImpl })
    expect(await api.account()).toEqual({ name: '网页用户' })
    expect(calls[0].headers['Jwt-Token']).toBe(webSession.token)
    expect(calls[0].headers['mubu-desktop']).toBeUndefined()
    expect(calls[0].headers.token).toBeUndefined()

    const doc = await api.getDocument('d9')
    expect(doc.name).toBe('网页文档')
    expect(calls[calls.length - 1].url).toContain('/document/edit/get')
    expect(calls[calls.length - 1].body.docId).toBe('d9')
  })

  it('网页端读取接口失败时回退到 /document/get', async () => {
    const urls: string[] = []
    const fetchImpl = (async (url: any) => {
      urls.push(String(url))
      if (String(url).endsWith('/document/edit/get')) return jsonResponse({ code: 17, data: null })
      return jsonResponse({ code: 0, data: { name: '只读文档', definition: { nodes: [] } } })
    }) as unknown as typeof fetch
    const api = new MubuApi(webSession, { fetchImpl })
    const doc = await api.getDocument('d1')
    expect(doc.name).toBe('只读文档')
    expect(urls.some((u) => u.endsWith('/document/get'))).toBe(true)
  })

  it('登录态失效与接口错误给出明确异常', async () => {
    const expired = (async () => new Response('unauthorized', { status: 401 })) as unknown as typeof fetch
    await expect(new MubuApi(desktopSession, { fetchImpl: expired }).account()).rejects.toBeInstanceOf(MubuSessionExpiredError)

    const codeExpired = (async () => jsonResponse({ code: 1001, data: null })) as unknown as typeof fetch
    await expect(new MubuApi(desktopSession, { fetchImpl: codeExpired }).account()).rejects.toBeInstanceOf(MubuSessionExpiredError)

    const bad = (async () => jsonResponse({ code: 17, data: null })) as unknown as typeof fetch
    await expect(new MubuApi(desktopSession, { fetchImpl: bad }).listFolder('0')).rejects.toThrow(/code=17/)
  })

  it('接受账号名提取的多种结构', () => {
    expect(extractAccountName({ user: { name: '小明' } })).toBe('小明')
    expect(extractAccountName({ name: 'red', nickname: '小红' })).toBe('小红')
    expect(extractAccountName(null)).toBe('')
  })
})
