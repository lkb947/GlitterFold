import { _electron as electron } from 'playwright'
import path from 'node:path'
import fs from 'node:fs'

const root = process.cwd()
const userData = path.join(root, 'tests', '.userdata-main')
const tmpDir = path.join(root, 'tests', '.tmp-manage')
const errors = []
const app = await electron.launch({
  executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
  args: ['--no-sandbox', '.'],
  cwd: root,
  env: { ...process.env, GF_USER_DATA: userData, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
})
const page = await app.firstWindow()
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('[console] ' + msg.text()) })
page.on('pageerror', (err) => errors.push('[pageerror] ' + (err.stack || err.message)))
await page.waitForTimeout(1500)
const step = (s) => console.log('\n=== ' + s)
const dumpTree = () => page.evaluate(() => {
  const f = (n) => ({
    text: (n.querySelector(':scope > .outline-content > .outline-body')?.innerText ?? n.querySelector(':scope > .outline-content > pre')?.innerText ?? (n.querySelector(':scope > .outline-content > table') ? '[TABLE]' : n.querySelector(':scope > .outline-content > figure') ? '[IMAGE]' : '')).replace(/\n/g, ' / '),
    kind: n.dataset.kind,
    todo: n.classList.contains('is-todo'),
    done: n.classList.contains('is-done'),
    note: n.querySelector(':scope > .outline-controls > .outline-note-badge')?.style.display !== 'none',
    children: Array.from(n.querySelectorAll(':scope > .outline-content > .outline-node')).map(f)
  })
  return Array.from(document.querySelectorAll('.gf-editor > .outline-node')).map(f)
})

step('reopen persisted doc')
console.log('dashboard cards:', await page.locator('.doc-card').count(), await page.locator('.doc-card-title').first().innerText())
await page.locator('.doc-card').first().click()
await page.waitForSelector('.ProseMirror')
await page.waitForTimeout(500)
console.log('title:', await page.locator('.doc-title-input').inputValue())
console.log('tree:', JSON.stringify(await dumpTree()).slice(0, 700))
await page.screenshot({ path: 'tests/manage-1-reopen.png' })

step('mind map jump back')
await page.getByRole('button', { name: '思维导图' }).click()
await page.waitForSelector('.mindmap-canvas svg')
await page.waitForTimeout(900)
console.log('map texts:', await page.evaluate(() => Array.from(document.querySelectorAll('.mindmap-canvas svg text')).map(t => t.textContent).filter(Boolean)))
const mapNode = page.locator('.mindmap-canvas svg text').filter({ hasText: '调研需求' }).first()
await mapNode.click({ force: true })
await page.waitForTimeout(700)
console.log('back to outline:', await page.locator('.gf-editor').count(), 'focused:', await page.locator('.ProseMirror-focused').count())
await page.screenshot({ path: 'tests/manage-2-jump.png' })

step('folder create / rename / move doc')
await page.locator('.mini-btn[title="新建文件夹"]').click()
await page.waitForSelector('.dialog-input')
await page.locator('.dialog-input').fill('工作区')
await page.getByRole('button', { name: '创建' }).click()
await page.waitForTimeout(500)
console.log('folder visible:', await page.locator('.folder-row', { hasText: '工作区' }).count())
const folderRow = page.locator('.folder-row', { hasText: '工作区' }).first()
await folderRow.hover()
await folderRow.locator('.row-action[title="重命名"]').click()
await page.waitForSelector('.dialog-input')
await page.locator('.dialog-input').fill('工作资料')
await page.getByRole('button', { name: '保存', exact: true }).click()
await page.waitForTimeout(500)
console.log('renamed folder:', await page.locator('.folder-row', { hasText: '工作资料' }).count())
const docRow = page.locator('.doc-row', { hasText: '项目计划' }).first()
await docRow.hover()
await docRow.locator('.row-action[title="移动到…"]').click()
await page.waitForSelector('.move-card')
await page.locator('.move-option', { hasText: '工作资料' }).click()
await page.getByRole('button', { name: '移到此处' }).click()
await page.waitForTimeout(600)
console.log('doc under folder?', await page.locator('.folder-row', { hasText: '工作资料' }).locator('xpath=following-sibling::div[1]').locator('.doc-row', { hasText: '项目计划' }).count())
await page.screenshot({ path: 'tests/manage-3-folder.png' })

step('trash + restore')
const docRow2 = page.locator('.doc-row', { hasText: '项目计划' }).first()
await docRow2.hover()
await docRow2.locator('.row-action[title="删除"]').click()
await page.waitForSelector('.dialog-card')
await page.getByRole('button', { name: '移入回收站' }).click()
await page.waitForTimeout(600)
console.log('after trash: dashboard?', await page.locator('.dashboard').count(), 'trash badge:', await page.locator('.foot-badge').innerText())
await page.locator('.foot-row', { hasText: '回收站' }).click()
await page.waitForSelector('.trash-view')
console.log('trash rows:', await page.locator('.trash-row').count(), (await page.locator('.trash-row').first().innerText()).replace(/\n/g, ' | '))
await page.locator('.trash-row', { hasText: '项目计划' }).getByRole('button', { name: '恢复' }).click()
await page.waitForTimeout(600)
console.log('trash rows after restore:', await page.locator('.trash-row').count())

step('backup')
const backupPath = path.join(tmpDir, 'backup.zip')
await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, backupPath)
await page.locator('.foot-row', { hasText: '备份与设置' }).click()
await page.waitForSelector('.settings-card')
await page.getByRole('button', { name: /导出完整备份/ }).click()
await page.waitForTimeout(900)
console.log('backup exists:', fs.existsSync(backupPath), fs.existsSync(backupPath) ? fs.statSync(backupPath).size : 0)
await page.screenshot({ path: 'tests/manage-4-settings.png' })
await page.locator('.settings-card .icon-btn').click()
await page.waitForTimeout(300)

step('fallback file import (OPML + Markdown)')
const files = [path.join(tmpDir, 'sample.opml'), path.join(tmpDir, 'sample.md')]
await app.evaluate(({ dialog }, paths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths }) }, files)
await page.locator('.sidebar .action-import').click()
await page.waitForSelector('.import-card')
await page.waitForTimeout(900)
console.log('detect card:', (await page.locator('.detect-card').innerText()).replace(/\n/g, ' | ').slice(0, 180))
await page.locator('.fallback-row button').click()
await page.waitForTimeout(1200)
console.log('report step title:', await page.locator('.import-header .dialog-title').innerText())
console.log('report summary:', (await page.locator('.report-summary').innerText()).replace(/\n/g, ' '))
console.log('report clean:', await page.locator('.report-clean').count(), 'report rows:', await page.locator('.report-row').count())
await page.screenshot({ path: 'tests/manage-5-file-report.png' })
await page.getByRole('button', { name: '打开导入的文档' }).click()
await page.waitForTimeout(900)
console.log('opened imported doc:', await page.locator('.doc-title-input').inputValue())
console.log('imported tree:', JSON.stringify(await dumpTree()).slice(0, 800))
await page.screenshot({ path: 'tests/manage-6-imported.png' })

step('search title-only + note')
await page.keyboard.press('Control+K')
await page.locator('.search-input').fill('补充备注')
await page.waitForTimeout(500)
console.log('note search results:', await page.locator('.search-result').count(), (await page.locator('.search-results').innerText()).replace(/\n/g, ' | ').slice(0, 200))
await page.locator('.search-input').fill('周会纪要')
await page.waitForTimeout(500)
console.log('title search first:', (await page.locator('.search-result').first().innerText()).replace(/\n/g, ' | ').slice(0, 120))
await page.locator('.search-input').press('Escape')

console.log('\nERRORS:', errors.length ? errors.join('\n').slice(0, 3000) : 'none')
await app.close()
