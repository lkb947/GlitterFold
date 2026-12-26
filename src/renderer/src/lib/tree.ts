import type { DocumentMeta, FolderRecord } from '@shared/types'

export function visibleFolders(folders: FolderRecord[]): FolderRecord[] {
  return folders.filter((f) => f.deletedAt == null)
}

export function visibleDocs(docs: DocumentMeta[]): DocumentMeta[] {
  return docs.filter((d) => d.deletedAt == null)
}

export function childFolders(folders: FolderRecord[], parentId: string | null): FolderRecord[] {
  return folders
    .filter((f) => f.deletedAt == null && (f.parentId ?? null) === (parentId ?? null))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt)
}

export function docsInFolder(docs: DocumentMeta[], folderId: string | null): DocumentMeta[] {
  return docs
    .filter((d) => d.deletedAt == null && (d.folderId ?? null) === (folderId ?? null))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export function descendantFolderIds(folders: FolderRecord[], rootId: string): Set<string> {
  const result = new Set<string>([rootId])
  let changed = true
  while (changed) {
    changed = false
    for (const f of folders) {
      if (f.deletedAt != null) continue
      if (f.parentId && result.has(f.parentId) && !result.has(f.id)) {
        result.add(f.id)
        changed = true
      }
    }
  }
  return result
}

export function folderPath(folders: FolderRecord[], folderId: string | null): FolderRecord[] {
  const path: FolderRecord[] = []
  let current = folderId
  const guard = new Set<string>()
  while (current && !guard.has(current)) {
    guard.add(current)
    const f = folders.find((x) => x.id === current)
    if (!f) break
    path.unshift(f)
    current = f.parentId
  }
  return path
}

export function trashRoots(folders: FolderRecord[], docs: DocumentMeta[]): { folders: FolderRecord[]; docs: DocumentMeta[] } {
  return {
    folders: folders.filter((f) => f.deletedAt != null && f.trashRootId === f.id),
    docs: docs.filter((d) => d.deletedAt != null && d.trashRootId === d.id)
  }
}

export function countDocsInFolderTree(folders: FolderRecord[], docs: DocumentMeta[], folderId: string): number {
  const ids = descendantFolderIds(folders, folderId)
  return docs.filter((d) => d.deletedAt == null && d.folderId && ids.has(d.folderId)).length
}

export function formatTime(ts: number | null | undefined): string {
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (sameDay) return `今天 ${hm}`
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${hm}`
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
