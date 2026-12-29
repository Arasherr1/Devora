import { test, expect, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const editor = (page: Page) => page.locator('.doc:not([hidden]) .cm-content')

async function replace(page: Page, text: string) {
  await editor(page).click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(text)
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/')
  await button(page, 'Continue locally').click()
  await button(page, 'New workspace').click()
  await page.getByLabel('Workspace name').fill('editor-check')
  await button(page, 'Create workspace').click()
  await expect(editor(page)).toContainText('Hello, Devora.', { timeout: 20000 })
})

test.afterEach(async ({ page }) => {
  if (!page.url().includes('#editor/')) return
  const result = await page.evaluate(async () => {
    const { csrf } = await (await fetch('/api/v1/session')).json()
    const path = '/api/v1/workspaces/' + location.hash.split('/')[1]
    return (await fetch(path + '/suspend', { method: 'POST', headers: { 'X-CSRF-Token': csrf } }))
      .ok
  })
  expect(result).toBe(true)
})

test('phone reviews a conflict and guards the merged draft against another edit', async ({
  page,
  context,
}) => {
  const other = await context.newPage()
  await other.goto(page.url())
  await expect(editor(other)).toContainText('Hello, Devora.', { timeout: 20000 })
  await replace(page, 'local draft')
  await replace(other, 'remote edit')
  await button(other, 'Save file').click()
  await expect(button(other, 'Save file')).toHaveText('Saved')
  await page.keyboard.press('Control+s')
  await button(page, 'Review changes').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('region')).toHaveText('remote edit')
  await button(page, 'Last opened').click()
  await expect(dialog.getByRole('region')).toContainText('Hello, Devora.', { timeout: 20000 })
  await expect(dialog.getByLabel('Edited draft')).toHaveValue('local draft')
  await dialog.getByLabel('Edited draft').fill('remote edit + local draft')
  await replace(other, 'second remote edit')
  await button(other, 'Save file').click()
  await expect(button(other, 'Save file')).toHaveText('Saved')
  await button(page, 'Use as draft').click()
  await expect(editor(page)).toContainText('remote edit + local draft')
  await page.keyboard.press('Control+s')
  await button(page, 'Review changes').click()
  await expect(dialog.getByRole('region')).toHaveText('second remote edit')
  await dialog.getByLabel('Edited draft').fill('second remote edit + local draft')
  await button(page, 'Use as draft').click()
  await button(page, 'Save file').click()
  await expect(button(page, 'Save file')).toHaveText('Saved')
  await other.reload()
  await expect(editor(other)).toContainText('second remote edit + local draft')
  await other.close()
})

test('a deleted file can be recovered to a new path without replacing another file', async ({
  page,
}) => {
  await replace(page, 'rescue me')
  const deleted = await page.evaluate(async () => {
    const { csrf } = await (await fetch('/api/v1/session')).json()
    const endpoint = '/api/v1/workspaces/' + location.hash.split('/')[1] + '/files'
    const { path, revision } = await (await fetch(endpoint + '?path=index.html')).json()
    return (
      await fetch(endpoint, {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', path, revision }),
      })
    ).ok
  })
  expect(deleted).toBe(true)
  await page.keyboard.press('Control+s')
  await button(page, 'Review changes').click()
  await page.getByLabel('New file path').fill('style.css')
  await button(page, 'Save a copy').click()
  await expect(page.getByText(/This path already exists/)).toBeVisible()
  await page.getByLabel('New file path').fill('recovered.html')
  await button(page, 'Save a copy').click()
  await expect(editor(page)).toHaveAttribute('aria-label', 'recovered.html')
  await page.reload()
  await expect(editor(page)).toContainText('rescue me')
  await button(page, 'Files').click()
  await button(page, 'style.css').click()
  await expect(editor(page)).toContainText('body {')
  await button(page, 'Files').click()
  await button(page, 'More actions · style.css').click()
  await button(page, 'Delete file').click()
  const updated = await page.evaluate(async () => {
    const { csrf } = await (await fetch('/api/v1/session')).json()
    const endpoint = '/api/v1/workspaces/' + location.hash.split('/')[1] + '/files'
    const { path, revision } = await (await fetch(endpoint + '?path=style.css')).json()
    return (
      await fetch(endpoint, {
        method: 'PUT',
        headers: { 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, revision, content: 'body { color: teal; }' }),
      })
    ).ok
  })
  expect(updated).toBe(true)
  await button(page, 'Delete').click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('File changed')
})

test('mobile Markdown reader keeps external content inert and project search selects the line', async ({
  page,
}) => {
  await button(page, 'Create file in new tab').click()
  await page.getByLabel('Path').fill('README.md')
  await page.getByRole('dialog').getByRole('button', { name: 'New file' }).click()
  await expect(editor(page)).toHaveAttribute('aria-label', 'README.md')
  await replace(
    page,
    '# A guide\n\nFind the needle here\n\n[Follow](https://example.invalid)\n\n![Test](https://example.invalid/p.png)\n\n<iframe src="https://example.invalid"></iframe>',
  )
  await button(page, 'Save file').click()
  await expect(button(page, 'Save file')).toHaveText('Saved')
  await button(page, 'Read Markdown').click()
  const article = page.getByRole('article')
  await expect(article.getByRole('heading')).toHaveText('A guide')
  await expect(article.locator('a, img, iframe')).toHaveCount(0)
  await button(page, 'Find a file or command').click()
  await page.getByRole('checkbox', { name: 'Search file contents' }).check()
  await page.getByRole('searchbox').fill('needle')
  await button(page, 'Search').click()
  await page.getByRole('dialog').getByText('Find the needle here').click()
  await expect(editor(page)).toBeVisible()
  await expect(page.getByText('Ln 3, Col 16')).toBeVisible()
})
