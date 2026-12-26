import { _electron as electron } from 'playwright'
import path from 'node:path'
import fs from 'node:fs'

const root = process.cwd()
const userData = path.join(root, 'tests', '.userdata-e2e')
fs.rmSync(userData, { recursive: true, force: true })
const errors = []
const app = await electron.launch({
  executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
  args: ['--no-sandbox', '.'],
  cwd: root,
  env: { ...process.env, GF_USER_DATA: userData, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
})
const page = await app.firstWindow()
page.on('console', (msg) => { console.log('CONSOLE', msg.type(), msg.text()); if (msg.type() === 'error') errors.push('[console] ' + msg.text()) })
page.on('pageerror', (err) => errors.push('[pageerror] ' + err.stack || err.message))
await page.waitForTimeout(1500)

const dumpTree = () => page.evaluate(() => {
  const f = (n) => ({
    text: n.querySelector(':scope > .outline-content > .outline-body')?.innerText ?? null,
    kind: n.dataset.kind,
    folded: n.dataset.folded,
    checked: n.querySelector(':scope > .outline-controls > input[type=checkbox]')?.checked ?? null,
    children: Array.from(n.querySelectorAll(':scope > .outline-content > .outline-node')).map(f)
  })
  return Array.from(document.querySelectorAll('.gf-editor > .outline-node')).map(f)
})

await page.locator('.sidebar .action-primary').click()
await page.waitForSelector('.ProseMirror')
await page.waitForTimeout(400)
console.log('after create:', JSON.stringify(await dumpTree()))

const first = page.locator('.gf-editor .outline-body').first()
await first.click()
await page.keyboard.type('第一行')
await page.keyboard.press('Enter')
await page.keyboard.type('第二行')
await page.keyboard.press('Tab')
await page.keyboard.type('子节点')
await page.keyboard.press('Enter')
await page.keyboard.type('第二个子节点')
await page.waitForTimeout(200)
console.log('after typing:', JSON.stringify(await dumpTree(), null, 1))
await page.screenshot({ path: 'tests/editor-1.png' })

// Shift+Tab outdent second child
await page.keyboard.press('Shift+Tab')
await page.waitForTimeout(100)
console.log('after shift-tab:', JSON.stringify(await dumpTree()))
await page.screenshot({ path: 'tests/editor-2.png' })
console.log('errors:', errors.length ? errors.join('\n').slice(0, 2000) : 'none')
fs.writeFileSync('tests/e2e-errors.txt', errors.join('\n'))
await app.close()
