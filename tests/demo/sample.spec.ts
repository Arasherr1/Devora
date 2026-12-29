import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

test('static demo edits, persists, blocks service calls and resets examples', async ({
  page,
  request,
}) => {
  const errors: string[] = []
  const calls: string[] = []
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.origin !== 'http://127.0.0.1:7860' || url.pathname.startsWith('/api/'))
      calls.push(url.pathname)
  })
  page.on('websocket', (socket) => calls.push(socket.url()))
  expect((await request.get('/api/v1/session')).status()).toBe(404)
  await page.goto('/')
  await expect(button('Open sample projects')).toBeVisible()
  await page.screenshot({ path: '.devora/landing.png' })
  await button('Open sample projects').click()
  await expect(page.locator('.space-link')).toHaveCount(3)
  await page.screenshot({ path: '.devora/home.png' })
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  expect(audit.violations.map((v) => v.id)).toEqual([])
  await page.locator('.space-link').filter({ hasText: 'Orbit Notes' }).click()
  const editor = page.locator('.doc:not([hidden]) .cm-content')
  await expect(editor).toContainText('Orbit Notes')
  await page.screenshot({ path: '.devora/editor.png' })
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('<main>Local changes</main>')
  await button('Save file').click()
  await expect(button('Save file')).toBeDisabled()
  await page.reload()
  await expect(editor).toContainText('Local changes')
  await button('Back to home').click()
  await page.getByRole('navigation').getByText('Account').click()
  page.once('dialog', (d) => d.accept())
  await button('Sign out').click()
  await button('Open sample projects').click()
  await page.locator('.space-link').filter({ hasText: 'Orbit Notes' }).click()
  await expect(editor).toContainText('Orbit Notes')
  expect(calls).toEqual([])
  expect(errors).toEqual([])
})
