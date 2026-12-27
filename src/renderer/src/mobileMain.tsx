import React from 'react'
import ReactDOM from 'react-dom/client'
import { App as CapacitorApp } from '@capacitor/app'
import App from './App'
import './styles.css'
import { markMobilePlatform } from './platform'
import { setAssetUrlResolver } from './lib/assetUrl'
import { useAppStore } from './store'
import { initMobileApi } from '../../mobile/api'

async function boot(): Promise<void> {
  markMobilePlatform()
  const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement)
  try {
    const { resolveAssetUrl } = await initMobileApi()
    setAssetUrlResolver(resolveAssetUrl)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    root.render(
      <div className="splash">
        <div className="splash-mark">折</div>
        <div className="splash-name">拾光折</div>
        <div className="splash-tip">初始化失败：{message}</div>
      </div>
    )
    return
  }
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
  const flush = (): void => {
    const state = useAppStore.getState()
    if (state.dirty) void state.flushSave()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
  window.addEventListener('pagehide', flush)
  void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) flush()
  })
  void CapacitorApp.addListener('backButton', () => {
    const modalBackdrop = document.querySelector<HTMLElement>('.modal-backdrop')
    if (modalBackdrop) {
      modalBackdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      return
    }
    const drawerBackdrop = document.querySelector<HTMLElement>('.mobile-drawer-backdrop')
    if (drawerBackdrop) {
      drawerBackdrop.click()
      return
    }
    const state = useAppStore.getState()
    if (state.activeDoc || state.view !== 'home') {
      void state.showDashboard()
      return
    }
    void CapacitorApp.exitApp()
  })
}

void boot()
