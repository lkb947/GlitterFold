import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

export async function ensureDataDir(path: string): Promise<void> {
  try {
    await Filesystem.mkdir({ path, directory: Directory.Data, recursive: true })
  } catch {
    // 目录已存在时部分平台会抛错，忽略
  }
}

export async function writeDataFile(path: string, bytes: Uint8Array): Promise<void> {
  const idx = path.lastIndexOf('/')
  if (idx > 0) await ensureDataDir(path.slice(0, idx))
  await Filesystem.writeFile({ path, data: bytesToBase64(bytes), directory: Directory.Data })
}

export async function writeDataText(path: string, text: string): Promise<void> {
  const idx = path.lastIndexOf('/')
  if (idx > 0) await ensureDataDir(path.slice(0, idx))
  await Filesystem.writeFile({ path, data: text, directory: Directory.Data, encoding: Encoding.UTF8 })
}

export async function readDataFile(path: string): Promise<Uint8Array | null> {
  try {
    const res = await Filesystem.readFile({ path, directory: Directory.Data })
    if (typeof res.data === 'string') return base64ToBytes(res.data)
    return new Uint8Array(await (res.data as Blob).arrayBuffer())
  } catch {
    return null
  }
}

export async function dataFileUri(path: string): Promise<string | null> {
  try {
    const res = await Filesystem.getUri({ path, directory: Directory.Data })
    return res.uri
  } catch {
    return null
  }
}

export async function dataFileExists(path: string): Promise<boolean> {
  try {
    await Filesystem.stat({ path, directory: Directory.Data })
    return true
  } catch {
    return false
  }
}

export async function writeCacheFile(path: string, bytes: Uint8Array): Promise<string> {
  const idx = path.lastIndexOf('/')
  if (idx > 0) {
    try {
      await Filesystem.mkdir({ path: path.slice(0, idx), directory: Directory.Cache, recursive: true })
    } catch {
      // ignore existing dir
    }
  }
  await Filesystem.writeFile({ path, data: bytesToBase64(bytes), directory: Directory.Cache })
  const uri = await Filesystem.getUri({ path, directory: Directory.Cache })
  return uri.uri
}

export async function writeCacheText(path: string, text: string): Promise<string> {
  await Filesystem.writeFile({ path, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 })
  const uri = await Filesystem.getUri({ path, directory: Directory.Cache })
  return uri.uri
}

export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.style.display = 'none'
    let settled = false
    let focusTimer: ReturnType<typeof setTimeout> | null = null
    const onFocus = (): void => {
      // 部分 WebView 取消文件选择时不会触发 cancel 事件，用窗口重新获得焦点兜底
      if (focusTimer) clearTimeout(focusTimer)
      focusTimer = setTimeout(() => {
        if (!input.files || input.files.length === 0) finish([])
      }, 700)
    }
    const cleanup = (): void => {
      if (focusTimer) clearTimeout(focusTimer)
      window.removeEventListener('focus', onFocus)
      input.remove()
    }
    const finish = (files: File[]): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(files)
    }
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])))
    input.addEventListener('cancel', () => finish([]))
    window.addEventListener('focus', onFocus)
    document.body.appendChild(input)
    input.click()
  })
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const raw = String(reader.result || '')
      resolve(raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw)
    }
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

export function fileToBytes(file: File): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsArrayBuffer(file)
  })
}
