import { test, expect } from '@playwright/test'

const agent = process.env.TEST_OLLAMA_AGENT === '1'
test(
  agent
    ? 'Qwen proposes a single reviewed edit, reject, apply and restore'
    : 'Qwen local Chat answers without edit privileges',
  async ({ page }) => {
    const external: string[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.protocol.startsWith('http') && url.origin !== 'http://localhost:3000')
        external.push(url.origin)
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.goto('/')
    await button('Continue locally').click()
    await button('New workspace').click()
    await page.getByLabel('Workspace name').fill('qwen-example')
    await button('Create workspace').click()
    await expect(page.locator('.doc:not([hidden]) .cm-content')).toContainText('Hello, Devora.')
    const base = '/api/v1/workspaces/' + new URL(page.url()).hash.split('/')[1]
    const file = 'sum.ts'
    const source = 'export function sum(a: number, b: number) { return a - b }\n'
    const { csrf } = await (await page.request.get('/api/v1/session')).json()
    const headers = { 'X-CSRF-Token': csrf, Origin: 'http://localhost:3000' }
    const saved = async () =>
      (await (await page.request.get(base + '/files?path=' + file)).json()).content
    expect(
      (
        await page.request.put(base + '/files', {
          headers,
          data: { path: file, content: source, revision: null },
        })
      ).status(),
    ).toBe(200)
    await button('Agent').click()
    const panel = page.getByRole('region', { name: 'Intelligence' })
    await expect(panel.getByText('qwen2.5-coder:7b', { exact: true })).toBeVisible()
    await expect(panel.getByLabel('Model mode')).toHaveValue('private')
    const edit = panel.getByRole('button', { name: 'Agent', exact: true })
    const prompt = 'Fix sum to add the two arguments. Replace only a - b with a + b.'
    if (agent) await edit.click()
    else {
      await expect(edit).toBeDisabled()
      const denied = await page.request.post(base + '/intelligence', {
        headers,
        data: { file, prompt, intent: 'agent', mode: 'private' },
      })
      expect(denied.status()).toBe(503)
    }
    await button('Choose files').click()
    const dialog = page.getByRole('dialog', { name: 'Choose files' })
    await dialog.getByLabel(file).check()
    await expect(dialog.getByLabel('index.html')).not.toBeChecked()
    await button('Use selection').click()
    await panel
      .getByRole('textbox')
      .fill(
        agent ? prompt : 'Which operator is used in this function? Name the operator in one word.',
      )
    await button('Send').click()
    const state = panel.locator('.di-reply strong').first()
    await expect(state).toHaveText(/^(Answered|Review required|Failed)$/, { timeout: 115000 })
    if (!agent) {
      await expect(state).toHaveText('Answered')
      await expect(panel.locator('.di-output')).toContainText(/minus|subtract|-/i)
      await expect(button('Apply patch')).toHaveCount(0)
    } else {
      await expect(state).toHaveText('Review required')
      await expect(panel.getByLabel('Proposed changes')).toContainText('a + b')
      expect(await saved()).toBe(source)
      await button('Reject').click()
      await expect(state).toHaveText('Cancelled')
      expect(await saved()).toBe(source)
      await button('Retry').click()
      await expect(state).toHaveText('Review required', { timeout: 115000 })
      expect(await saved()).toBe(source)
      await button('Apply patch').click()
      await expect(state).toHaveText('Verified')
      expect(await saved()).toBe(source.replace('a - b', 'a + b'))
      await button('Restore checkpoint').click()
      await button('Restore').click()
      await expect(state).toHaveText('Restored')
    }
    expect(await saved()).toBe(source)
    expect(external).toEqual([])
  },
)
