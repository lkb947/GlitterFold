import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.glitterfold.app',
  appName: '拾光折',
  webDir: 'dist/mobile',
  server: {
    androidScheme: 'https'
  }
}

export default config
