import type { SqlDriver } from './sqlDriver'

export const SCHEMA_VERSION = 2

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    parent_id TEXT,
    sort_order REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    trash_root_id TEXT
  );
  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    folder_id TEXT,
    title TEXT NOT NULL DEFAULT '未命名文档',
    content_json TEXT NOT NULL,
    favorite INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    trash_root_id TEXT,
    last_opened_at INTEGER,
    source TEXT NOT NULL DEFAULT 'local',
    mubu_doc_id TEXT,
    mubu_version INTEGER,
    imported_at INTEGER,
    node_count INTEGER NOT NULL DEFAULT 1,
    kind TEXT NOT NULL DEFAULT 'note',
    diary_date TEXT,
    diary_group TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    ediary_id TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_mubu_id
    ON documents(mubu_doc_id) WHERE mubu_doc_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_documents_folder ON documents(folder_id);
  CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL UNIQUE,
    mime TEXT NOT NULL,
    ext TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    original_name TEXT,
    source_url TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS node_search (
    doc_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (doc_id, node_id)
  );
  CREATE TABLE IF NOT EXISTS import_jobs (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    status TEXT NOT NULL,
    target_folder_id TEXT,
    target_folder_name TEXT NOT NULL DEFAULT '',
    total INTEGER NOT NULL DEFAULT 0,
    processed INTEGER NOT NULL DEFAULT 0,
    succeeded INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    current_item TEXT,
    options_json TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS import_items (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    source_id TEXT NOT NULL,
    source_name TEXT NOT NULL,
    source_folder_path TEXT,
    target_folder_id TEXT,
    local_doc_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT,
    warnings_json TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_import_items_job ON import_items(job_id);
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`

export async function migrateSchema(driver: SqlDriver): Promise<void> {
  await driver.exec(SCHEMA_SQL)
  // 旧库兼容：补齐可能缺失的列
  const ensureColumn = async (table: string, column: string, ddl: string): Promise<void> => {
    const cols = await driver.all<{ name: string }>(`PRAGMA table_info(${table})`)
    if (!cols.some((c) => c.name === column)) await driver.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
  }
  await ensureColumn('documents', 'trash_root_id', 'TEXT')
  await ensureColumn('documents', 'last_opened_at', 'INTEGER')
  await ensureColumn('documents', 'mubu_doc_id', 'TEXT')
  await ensureColumn('documents', 'mubu_version', 'INTEGER')
  await ensureColumn('documents', 'imported_at', 'INTEGER')
  await ensureColumn('documents', 'node_count', 'INTEGER NOT NULL DEFAULT 1')
  await ensureColumn('folders', 'trash_root_id', 'TEXT')
  await ensureColumn('documents', 'kind', "TEXT NOT NULL DEFAULT 'note'")
  await ensureColumn('documents', 'diary_date', 'TEXT')
  await ensureColumn('documents', 'diary_group', 'TEXT')
  await ensureColumn('documents', 'tags_json', "TEXT NOT NULL DEFAULT '[]'")
  await ensureColumn('documents', 'ediary_id', 'TEXT')
  await driver.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_ediary_id ON documents(ediary_id) WHERE ediary_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_documents_kind_date ON documents(kind, diary_date);
    PRAGMA user_version = ${SCHEMA_VERSION};
  `)
}
