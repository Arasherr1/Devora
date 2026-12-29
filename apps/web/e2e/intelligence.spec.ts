import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

test('phone plans separate offline edits, reviews one, rejects one, then restores', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.setViewportSize({ width: 375, height: 810 })
  await page.goto('/')
  await button('Continue locally').click()
  await button('New workspace').click()
  await page.getByLabel('Workspace name').fill('offline-review')
  await button('Create workspace').click()
  const editor = page.locator('.doc:not([hidden]) .cm-content')
  await expect(editor).toContainText('Hello, Devora.')
  const workspace = '/api/v1/workspaces/' + new URL(page.url()).hash.split('/')[1]
  const fixtures = await page.evaluate(async (base) => {
    const { csrf } = await (await fetch('/api/v1/session')).json()
    const results = []
    for (const [path, content] of [
      ['notes.md', 'Hello world'],
      ['draft.md', 'Hello draft'],
      ['.devoraignore', 'draft.md'],
    ]) {
      results.push(
        (
          await fetch(base + '/files', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
            body: JSON.stringify({ path, content, revision: null }),
          })
        ).status,
      )
    }
    return results
  }, workspace)
  expect(fixtures).toEqual([200, 200, 200])
  const saved = async (path: string) =>
    (await (await page.request.get(workspace + '/files?path=' + path)).json()).content
  await button('Agent').click()
  const panel = page.getByRole('region', { name: 'Intelligence' })
  await expect(panel.getByText('Offline mock', { exact: true })).toBeVisible()
  await panel.getByRole('button', { name: 'Agent', exact: true }).click()
  await button('Choose files').click()
  const dialog = page.getByRole('dialog', { name: 'Choose files' })
  await expect(dialog.getByLabel('index.html')).toBeChecked()
  await expect(dialog.getByText('draft.md')).toHaveCount(0)
  await dialog.getByLabel('notes.md').check()
  await button('Use selection').click()
  await panel.getByRole('textbox').fill('Replace "Hello" with "Greetings"')
  await button('Send').click()
  const reviews = panel.getByRole('group', { name: 'File reviews' })
  const first = reviews.getByRole('button', { name: /index.html/ })
  const second = reviews.getByRole('button', { name: /notes.md/ })
  await expect(first).toContainText('Review required')
  await expect(second).toContainText('Review required')
  await expect(panel.getByLabel('Proposed changes')).toContainText('Greetings world')
  expect(await saved('notes.md')).toBe('Hello world')
  expect(await saved('index.html')).toContain('Hello, Devora.')
  const { violations } = await new AxeBuilder({ page })
    .include('.di-root')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual([])
  await button('Reject').click()
  await expect(second).toContainText('Cancelled')
  await first.click()
  await expect(panel.getByLabel('Proposed changes')).toContainText('Greetings, Devora.')
  await button('Apply patch').click()
  await expect(first).toContainText('Verified')
  expect(await saved('index.html')).toContain('Greetings, Devora.')
  expect(await saved('notes.md')).toBe('Hello world')
  await button('Restore checkpoint').click()
  await button('Restore').click()
  await expect(first).toContainText('Restored')
  await button('Editor').click()
  await expect(editor).toContainText('Hello, Devora.')
  await button('Back to home').click()
  await button('Workspace actions · offline-review').click()
  await button('Suspend').click()
  await expect(page.getByText('suspended', { exact: true })).toBeVisible()
})
