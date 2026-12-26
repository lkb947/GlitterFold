import { _electron as electron } from 'playwright'
import path from 'node:path'
import fs from 'node:fs'

const root = process.cwd()
const userData = path.join(root, 'tests', '.userdata-main')
fs.rmSync(userData, { recursive: true, force: true })
const tmpDir = path.join(root, 'tests', '.tmp-main')
fs.rmSync(tmpDir, { recursive: true, force: true })
fs.mkdirSync(tmpDir, { recursive: true })
const pngPath = path.join(tmpDir, 'pixel.png')
fs.writeFileSync(pngPath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64'))
const errors = []
let app, page

async function launch() {
  app = await electron.launch({
    executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: ['--no-sandbox', '.'],
    cwd: root,
    env: { ...process.env, GF_USER_DATA: userData, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
  })
  page = await app.firstWindow()
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push('[console] ' + msg.text()) })
  page.on('pageerror', (err) => errors.push('[pageerror] ' + (err.stack || err.message)))
  await page.waitForTimeout(1400)
}
const dumpTree = () => page.evaluate(() => {
  const f = (n) => ({
    text: (n.querySelector(':scope > .outline-content > .outline-body')?.innerText ?? n.querySelector(':scope > .outline-content > pre')?.innerText ?? (n.querySelector(':scope > .outline-content > table') ? '[TABLE]' : n.querySelector(':scope > .outline-content > figure') ? '[IMAGE]' : '')).replace(/\n/g, ' / '),
    kind: n.dataset.kind,
    folded: n.dataset.folded,
    todo: n.classList.contains('is-todo'),
    done: n.classList.contains('is-done'),
    hasNote: n.querySelector(':scope > .outline-controls > .outline-note-badge')?.style.display !== 'none',
    children: Array.from(n.querySelectorAll(':scope > .outline-content > .outline-node')).map(f)
  })
  return Array.from(document.querySelectorAll('.gf-editor > .outline-node')).map(f)
})
const clickNode = async (text) => {
  await page.locator('.gf-editor .outline-body', { hasText: text }).first().click()
  await page.waitForTimeout(80)
}
const step = (name) => console.log('\n=== ' + name)

await launch()
step('create + type hierarchy')
await page.locator('.sidebar .action-primary').click()
await page.waitForSelector('.ProseMirror')
await page.locator('.doc-title-input').fill('项目计划')
await page.locator('.doc-title-input').press('Enter')
await page.locator('.gf-editor .outline-body').first().click()
await page.keyboard.type('目标')
await page.keyboard.press('Enter')
await page.keyboard.type('完成初稿')
await page.keyboard.press('Tab')
await page.keyboard.press('Enter')
await page.keyboard.type('[]')
await page.keyboard.press('Space')
await page.keyboard.type('调研需求')
await page.keyboard.press('Enter')
await page.keyboard.type('整理资料')
await page.waitForTimeout(150)
console.log(JSON.stringify(await dumpTree()))
await page.screenshot({ path: 'tests/shot-1-outline.png' })

step('todo checkbox + fold + note')
await page.locator('.gf-editor .outline-body').filter({ hasText: /^调研需求$/ }).locator('xpath=../..').locator(':scope > .outline-controls > input[type=checkbox]').check()
await page.waitForTimeout(100)
await clickNode('目标')
await page.locator('.outline-fold').first().click()
await page.waitForTimeout(120)
console.log('folded:', JSON.stringify(await dumpTree()))
await page.locator('.outline-fold').first().click()
await page.waitForTimeout(150)
console.log('node collapsed class:', await page.locator('.gf-editor > .outline-node').first().getAttribute('class'))
await page.locator('.tool-btn[title^="为当前节点"]').click()
await page.waitForTimeout(250)
if (await page.locator('.note-textarea').count()) {
  await page.locator('.note-textarea').fill('这是目标的补充备注说明')
  await page.waitForTimeout(150)
}
console.log('after note:', JSON.stringify(await dumpTree()))

step('code block + new node + table + image')
await page.locator('.gf-editor .outline-body', { hasText: '完成初稿' }).first().click()
await page.locator('.tool-btn[title="切换为代码块"]').click()
await page.waitForTimeout(150)
console.log('code converted:', JSON.stringify(await dumpTree()))
await page.keyboard.press('Control+Enter')
await page.waitForTimeout(100)
await page.keyboard.type('代码之后')
await page.locator('.tool-btn[title="在下方插入表格"]').click()
await page.waitForTimeout(200)
console.log('table inserted:', JSON.stringify(await dumpTree()))
await page.screenshot({ path: 'tests/shot-2-blocks.png' })
// image via mocked file dialog
await app.evaluate(({ dialog }, p) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
}, pngPath)
await clickNode('代码之后')
await page.locator('.tool-btn[title^="插入图片"]').click()
await page.waitForTimeout(500)
console.log('image inserted:', JSON.stringify(await dumpTree()))
await page.screenshot({ path: 'tests/shot-3-image.png' })

step('move node with Alt+ArrowDown')
await clickNode('代码之后')
await page.keyboard.press('Alt+ArrowDown')
await page.waitForTimeout(150)
console.log('after alt-down:', JSON.stringify((await dumpTree()).map(n => n.text + '[' + n.kind + ']')))

step('wait save')
await page.waitForTimeout(1200)
console.log('save status:', await page.locator('.save-status').innerText(), '| nodeCount text:', await page.locator('.doc-meta').innerText())

step('search')
await page.keyboard.press('Control+K')
await page.waitForSelector('.search-input')
await page.locator('.search-input').fill('调研')
await page.waitForTimeout(500)
console.log('search results:', await page.locator('.search-result').count(), (await page.locator('.search-results').innerText()).replace(/\n/g, ' | ').slice(0, 220))
await page.locator('.search-input').press('Enter')
await page.waitForTimeout(500)
console.log('search open?', await page.locator('.search-panel').count(), ' editor focused?', await page.locator('.ProseMirror-focused').count())
await page.screenshot({ path: 'tests/shot-4-search-jump.png' })

step('mind map')
await page.getByRole('button', { name: '思维导图' }).click()
await page.waitForSelector('.mindmap-canvas svg', { timeout: 10000 })
await page.waitForTimeout(1200)
const mapInfo = await page.evaluate(() => ({ svg: !!document.querySelector('.mindmap-canvas svg'), texts: Array.from(document.querySelectorAll('.mindmap-canvas svg text')).map(t => t.textContent).filter(Boolean).slice(0, 12) }))
console.log('map:', JSON.stringify(mapInfo))
await page.screenshot({ path: 'tests/shot-5-mindmap.png' })
const pngOut = path.join(tmpDir, 'map-export.png')
const svgOut = path.join(tmpDir, 'map-export.svg')
let saveIndex = 0
const savePaths = [pngOut, svgOut]
await app.evaluate(({ dialog }, paths) => {
  let i = 0
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: paths[i++] })
}, savePaths)
await page.getByRole('button', { name: '导出 PNG' }).click()
await page.waitForTimeout(1800)
await page.getByRole('button', { name: '导出 SVG' }).click()
await page.waitForTimeout(1800)
console.log('png exists:', fs.existsSync(pngOut), fs.existsSync(pngOut) ? fs.statSync(pngOut).size : 0, '| svg exists:', fs.existsSync(svgOut), fs.existsSync(svgOut) ? fs.statSync(svgOut).size : 0)

step('export md via menu')
const mdOut = path.join(tmpDir, 'project.md')
await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, mdOut)
await page.locator('.menu-wrap .icon-btn').click()
await page.locator('.pop-item', { hasText: '导出 Markdown' }).click()
await page.waitForTimeout(600)
console.log('md exists:', fs.existsSync(mdOut), fs.existsSync(mdOut) ? fs.readFileSync(mdOut, 'utf8').slice(0, 500).replace(/\n/g, ' / ') : '')
console.log('\nERRORS:', errors.length ? errors.join('\n').slice(0, 3000) : 'none')
await page.screenshot({ path: 'tests/shot-6-final.png' })
await app.close()
