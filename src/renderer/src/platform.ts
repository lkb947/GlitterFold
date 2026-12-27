let mobile = false

export function markMobilePlatform(): void {
  mobile = true
  document.documentElement.classList.add('mobile')
}

export function isMobilePlatform(): boolean {
  return mobile
}
