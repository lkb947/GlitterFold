type AssetUrlResolver = (assetId: string) => string | null

let resolver: AssetUrlResolver | null = null

export function setAssetUrlResolver(fn: AssetUrlResolver | null): void {
  resolver = fn
}

const ASSET_SRC_RE = /^asset:\/\/(?:local\/)?(.+)$/i

export function resolveAssetSrc(src: string): string {
  if (!src || !resolver) return src
  const m = ASSET_SRC_RE.exec(src)
  if (!m) return src
  let assetId = m[1]
  try {
    assetId = decodeURIComponent(assetId)
  } catch {
    // keep raw id
  }
  return resolver(assetId) || src
}
