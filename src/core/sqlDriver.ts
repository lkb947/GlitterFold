export type SqlValue = string | number | null

export interface SqlStatement {
  sql: string
  params?: SqlValue[]
}

/**
 * 跨端 SQL 驱动：桌面端包 node:sqlite，移动端包 Capacitor SQLite。
 * 所有方法异步，桌面驱动内部为同步调用包 Promise。
 */
export interface SqlDriver {
  exec(sql: string): Promise<void>
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>
  get<T = any>(sql: string, params?: SqlValue[]): Promise<T | undefined>
  all<T = any>(sql: string, params?: SqlValue[]): Promise<T[]>
  runBatch(statements: SqlStatement[]): Promise<void>
  transaction<T>(fn: () => Promise<T>): Promise<T>
}

export function randomId(prefix: string): string {
  const c = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined
  if (c && typeof c.randomUUID === 'function') {
    return `${prefix}_${String(c.randomUUID()).replace(/-/g, '').slice(0, 16)}`
  }
  let body = ''
  while (body.length < 16) body += Math.floor(Math.random() * 16).toString(16)
  return `${prefix}_${body}`
}

export function chunkStatements(statements: SqlStatement[], size = 200): SqlStatement[][] {
  const chunks: SqlStatement[][] = []
  for (let i = 0; i < statements.length; i += size) {
    chunks.push(statements.slice(i, i + size))
  }
  return chunks
}
