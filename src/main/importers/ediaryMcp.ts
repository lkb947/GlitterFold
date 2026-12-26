import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

export class EdiaryMcpError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EdiaryMcpError'
  }
}

/** 只允许调用只读工具，绝不修改用户的 .edf 文件 */
export const EDIARY_READ_TOOLS = new Set<string>([
  'ediary_system_echo',
  'ediary_system_version',
  'ediary_system_status',
  'ediary_system_help',
  'ediary_file_open',
  'ediary_file_close',
  'ediary_file_info',
  'ediary_file_list_recent',
  'ediary_diary_get',
  'ediary_diary_list',
  'ediary_diary_list_by_date',
  'ediary_diary_list_sub',
  'ediary_diary_list_by_tag',
  'ediary_diary_get_texts',
  'ediary_diary_search',
  'ediary_diary_calendar',
  'ediary_diary_on_this_day',
  'ediary_doc_get',
  'ediary_doc_list',
  'ediary_doc_list_sub',
  'ediary_doc_list_by_tag',
  'ediary_tag_list',
  'ediary_attach_list',
  'ediary_attach_get',
  'ediary_stats_get'
])

const REQUIRED_TOOLS = [
  'ediary_file_open',
  'ediary_file_close',
  'ediary_file_info',
  'ediary_diary_list',
  'ediary_diary_get',
  'ediary_doc_list',
  'ediary_doc_get',
  'ediary_tag_list'
]

const activeClients = new Set<EdiaryMcpClient>()

export function closeAllEdiaryClients(): void {
  for (const client of [...activeClients]) {
    try {
      client.close()
    } catch {
      // ignore cleanup failure
    }
  }
}

export interface EdiaryMcpOptions {
  exePath: string
  command?: string
  args?: string[]
  password?: string
  env?: Record<string, string>
  handshakeTimeoutMs?: number
  requestTimeoutMs?: number
  maxLineBytes?: number
}

interface PendingRequest {
  resolve: (value: any) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
  method: string
}

export class EdiaryMcpClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private seq = 1
  private pending = new Map<number, PendingRequest>()
  private stderrText = ''
  private exited = false
  private closedByUser = false
  private tools: Map<string, any> | null = null
  private readonly handshakeTimeoutMs: number
  private readonly requestTimeoutMs: number
  private readonly maxLineBytes: number

  constructor(private readonly opts: EdiaryMcpOptions) {
    this.handshakeTimeoutMs = opts.handshakeTimeoutMs ?? 10000
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 30000
    this.maxLineBytes = opts.maxLineBytes ?? 64 * 1024 * 1024
  }

  get password(): string | undefined {
    return this.opts.password
  }

  isAlive(): boolean {
    return Boolean(this.child) && !this.exited
  }

  async connect(): Promise<void> {
    if (this.child) return
    const env: Record<string, string | undefined> = { ...process.env }
    if (this.opts.password) env.EDIARY_FILE_PASSWORD = this.opts.password
    if (this.opts.env) Object.assign(env, this.opts.env)
    const child = spawn(this.opts.command ?? this.opts.exePath, this.opts.args ?? ['--mcp'], {
      windowsHide: true,
      shell: false,
      env
    })
    this.child = child
    activeClients.add(this)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.handleData(chunk))
    child.stderr.on('data', (chunk: Buffer | string) => {
      if (this.stderrText.length < 4000) this.stderrText += String(chunk)
    })
    child.on('error', (err) => {
      this.exited = true
      this.failAll(new EdiaryMcpError(`无法启动 eDiary：${err.message}`))
    })
    child.on('exit', () => {
      this.exited = true
      if (!this.closedByUser) {
        const detail = this.sanitizeStderr()
        this.failAll(new EdiaryMcpError(detail ? `eDiary 进程已退出：${detail}` : 'eDiary 进程已退出'))
      }
    })
    try {
      await this.request(
        'initialize',
        {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'glitterfold', version: '1.0.0' }
        },
        this.handshakeTimeoutMs
      )
      this.notify('notifications/initialized')
      const tools = await this.listTools()
      const missing = REQUIRED_TOOLS.filter((t) => !tools.has(t))
      if (missing.length) {
        throw new EdiaryMcpError(`当前 eDiary 不支持直连读取（缺少工具：${missing.join('、')}），需要 eDiary 4.4.4 及以上版本`)
      }
    } catch (err) {
      const wrapped = err instanceof EdiaryMcpError ? err : new EdiaryMcpError(err instanceof Error ? err.message : String(err))
      this.close()
      throw wrapped
    }
  }

  private sanitizeStderr(): string {
    let text = this.stderrText.trim()
    const pw = this.opts.password
    if (pw) text = text.split(pw).join('•••')
    return text.replace(/\s+/g, ' ').slice(0, 300)
  }

  private handleData(chunk: string): void {
    this.buffer += chunk
    if (this.buffer.length > this.maxLineBytes && !this.buffer.includes('\n')) {
      this.buffer = ''
    }
    let idx: number
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '')
      this.buffer = this.buffer.slice(idx + 1)
      if (!line.trim()) continue
      let msg: any
      try {
        msg = JSON.parse(line)
      } catch {
        continue
      }
      if (msg && msg.id != null && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id) as PendingRequest
        this.pending.delete(msg.id)
        clearTimeout(p.timer)
        if (msg.error) {
          p.reject(new EdiaryMcpError(String(msg.error.message || JSON.stringify(msg.error))))
        } else {
          p.resolve(msg.result)
        }
      }
    }
  }

  private notify(method: string, params?: unknown): void {
    if (!this.child || this.exited) return
    const msg: Record<string, unknown> = { jsonrpc: '2.0', method }
    if (params !== undefined) msg.params = params
    try {
      this.child.stdin.write(`${JSON.stringify(msg)}\n`)
    } catch {
      // ignore notification write failure
    }
  }

  private request(method: string, params: unknown, timeoutMs = this.requestTimeoutMs): Promise<any> {
    if (!this.child || this.exited) return Promise.reject(new EdiaryMcpError('eDiary 进程已退出'))
    const id = this.seq++
    const payload: Record<string, unknown> = { jsonrpc: '2.0', id, method }
    if (params !== undefined) payload.params = params
    const line = JSON.stringify(payload)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new EdiaryMcpError(method === 'initialize' ? '等待 eDiary 响应超时，当前版本可能不支持直连读取' : `等待 eDiary 响应超时（${method}）`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer, method })
      try {
        this.child?.stdin.write(`${line}\n`)
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new EdiaryMcpError(`向 eDiary 发送请求失败：${err instanceof Error ? err.message : String(err)}`))
      }
    })
  }

  async listTools(force = false): Promise<Map<string, any>> {
    if (this.tools && !force) return this.tools
    const result = await this.request('tools/list', {}, this.handshakeTimeoutMs)
    const list: any[] = Array.isArray(result?.tools) ? result.tools : []
    const map = new Map<string, any>()
    for (const tool of list) {
      if (tool && typeof tool.name === 'string') map.set(tool.name, tool)
    }
    this.tools = map
    return map
  }

  async callTool<T = any>(name: string, args: Record<string, unknown> = {}, timeoutMs = this.requestTimeoutMs): Promise<T> {
    if (!EDIARY_READ_TOOLS.has(name)) {
      throw new EdiaryMcpError(`不允许调用非只读工具：${name}`)
    }
    const result = await this.request('tools/call', { name, arguments: args }, timeoutMs)
    const content: any[] = Array.isArray(result?.content) ? result.content : []
    const text = content
      .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text as string)
      .join('\n')
    let data: any = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
    }
    if (result?.isError) {
      let msg = 'eDiary 返回错误'
      if (typeof data === 'string' && data.trim()) msg = data.trim()
      else if (data && typeof data === 'object') {
        msg = String((data as any).data?.error || (data as any).message || JSON.stringify(data))
      }
      throw new EdiaryMcpError(msg)
    }
    return data as T
  }

  private failAll(err: Error): void {
    for (const [id, p] of [...this.pending]) {
      this.pending.delete(id)
      clearTimeout(p.timer)
      p.reject(err)
    }
  }

  close(): void {
    this.closedByUser = true
    activeClients.delete(this)
    const child = this.child
    this.child = null
    this.failAll(new EdiaryMcpError('eDiary 会话已关闭'))
    if (!child) return
    try {
      child.stdin.end()
    } catch {
      // ignore
    }
    try {
      child.kill()
    } catch {
      // ignore
    }
    if (process.platform === 'win32' && child.pid) {
      try {
        execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {
          // ignore taskkill result
        })
      } catch {
        // ignore
      }
    }
  }
}
