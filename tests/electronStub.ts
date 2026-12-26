export const shell = {
  async openPath(): Promise<string> {
    return ''
  },
  async openExternal(): Promise<void> {
    return undefined
  }
}

export const app = {
  getPath: () => '',
  getVersion: () => '1.0.0'
}

export const BrowserWindow = class {}
