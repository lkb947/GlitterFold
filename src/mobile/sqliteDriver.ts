import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite'
import type { SqlDriver, SqlStatement, SqlValue } from '../core/sqlDriver'

const DB_NAME = 'glitterfold'
const DB_VERSION = 2

/**
 * 移动端 SQLite 驱动：底层为 @capacitor-community/sqlite 的异步连接。
 * 所有操作经内部队列串行执行，事务内的调用直通不再入队。
 */
export class MobileSqliteDriver implements SqlDriver {
  private conn: SQLiteDBConnection | null = null
  private txDepth = 0
  private queue: Promise<unknown> = Promise.resolve()

  async open(): Promise<void> {
    const sqlite = new SQLiteConnection(CapacitorSQLite)
    try {
      await sqlite.checkConnectionsConsistency()
    } catch {
      // 忽略一致性检查失败，继续走创建/重取连接
    }
    const existing = await sqlite.isConnection(DB_NAME, false)
    this.conn = existing.result
      ? await sqlite.retrieveConnection(DB_NAME, false)
      : await sqlite.createConnection(DB_NAME, false, 'no-encryption', DB_VERSION, false)
    await this.conn.open()
  }

  async close(): Promise<void> {
    if (!this.conn) return
    try {
      await this.conn.close()
    } catch {
      // ignore close failure
    }
    this.conn = null
  }

  private db(): SQLiteDBConnection {
    if (!this.conn) throw new Error('数据库尚未初始化')
    return this.conn
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    if (this.txDepth > 0) return fn()
    const run = this.queue.then(fn, fn)
    this.queue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private txFlag(): boolean {
    return this.txDepth === 0
  }

  exec(sql: string): Promise<void> {
    return this.enqueue(async () => {
      await this.db().execute(sql, this.txFlag())
    })
  }

  run(sql: string, params: SqlValue[] = []): Promise<{ changes: number }> {
    return this.enqueue(async () => {
      const result = await this.db().run(sql, params as any[], this.txFlag())
      const changes = (result.changes as any)?.changes ?? (result.changes as any) ?? 0
      return { changes: Number(changes) }
    })
  }

  get<T = any>(sql: string, params: SqlValue[] = []): Promise<T | undefined> {
    return this.enqueue(async () => {
      const result = await this.db().query(sql, params as any[])
      const values = result.values ?? []
      return values[0] as T | undefined
    })
  }

  all<T = any>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.enqueue(async () => {
      const result = await this.db().query(sql, params as any[])
      return (result.values ?? []) as T[]
    })
  }

  runBatch(statements: SqlStatement[]): Promise<void> {
    return this.enqueue(async () => {
      if (!statements.length) return
      const set = statements.map((stmt) => ({ statement: stmt.sql, values: (stmt.params ?? []) as any[] }))
      await this.db().executeSet(set, this.txFlag())
    })
  }

  transaction<T>(fn: () => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      const db = this.db()
      this.txDepth += 1
      try {
        await db.beginTransaction()
        const result = await fn()
        await db.commitTransaction()
        return result
      } catch (err) {
        try {
          await db.rollbackTransaction()
        } catch {
          // ignore rollback failure
        }
        throw err
      } finally {
        this.txDepth -= 1
      }
    })
  }
}
