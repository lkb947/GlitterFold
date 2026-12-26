import { _electron as electron } from 'playwright'
import path from 'node:path'
import fs from 'node:fs'

const root = process.cwd()
const userData = path.join(root, 'tests', '.userdata-smoke')
const errors = []
const app = await electron.launch({
  executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
  args: ['--no-sandbox', '.'],
  cwd: root,
  env: { ...process.env, GF_USER_DATA: userData, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
})
const page = await app.firstWindow()
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('[console] ' + msg.text()) })
page.on('pageerror', (err) => errors.push('[pageerror] ' + err.message))
await page.waitForTimeout(2500)
console.log('title:', await page.title())
console.log('text:', (await page.locator('body').innerText()).slice(0, 400).replace(/\n/g, ' | '))
await page.screenshot({ path: 'tests/smoke-dashboard.png' })
fs.writeFileSync('tests/smoke-errors.txt', errors.join('\n'))
console.log('errors:', errors.length ? errors.join('\n').slice(0, 1500) : 'none')
await app.close()
