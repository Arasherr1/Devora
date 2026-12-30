import { test, expect } from '@playwright/test'

// Opt in against the trusted-local Docker daemon. Never target a shared deployment.
if (process.env.DEVORA_E2E_DOCKER === '1') {
  test('Docker workflow uses a real PTY, Git, forwarded HTTP and persistent storage', async ({
    page,
  }) => {
    test.setTimeout(240000)
    page.setDefaultTimeout(15000)
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.goto('/')
    await expect(page.getByText('Local development')).toBeVisible()
    await button('Continue locally').click()
    await expect(page.getByText('Docker development')).toBeVisible()
    const name = 'compute-' + Date.now()
    await button('New workspace').click()
    await page.getByLabel('Workspace name').fill(name)
    await page.getByRole('combobox', { name: 'Template', exact: true }).selectOption('node')
    await page
      .getByRole('combobox', { name: 'Resource profile', exact: true })
      .selectOption('small')
    await button('Create workspace').click()
    const editor = page.locator('.doc:not([hidden]) .cm-content')
    try {
      await expect(editor).toContainText('Hello, Devora!', { timeout: 95000 })
      if (process.env.ENABLE_LSP === 'true') {
        await editor.click()
        await page.keyboard.press('Control+a')
        await page.keyboard.insertText("const label = 'device'\nlabel.toUpper")
        await expect(editor.locator('.cm-lintRange-error').first()).toBeVisible({ timeout: 30000 })
        await page.keyboard.press('Control+Space')
        await expect(
          page.locator('.cm-completionLabel').filter({ hasText: 'toUpperCase' }).first(),
        ).toBeVisible({ timeout: 15000 })
        await page.keyboard.press('Escape')
      }
      await editor.click()
      await page.keyboard.press('Control+a')
      await page.keyboard.insertText(
        "import {createServer} from 'node:http'\ncreateServer((req,res)=>res.end('Hello from the PTY')).listen(3000,'127.0.0.1')\n",
      )
      await button('Save file').click()
      await expect(button('Save file')).toBeDisabled()
      await button('Terminal').click()
      await expect(page.getByText('Connected', { exact: true })).toBeVisible()
      await page.locator('.xterm-helper-textarea').focus()
      await page.keyboard.type('git init -b main && node index.js')
      await page.keyboard.press('Enter')
      await expect(page.locator('.xterm-rows')).toContainText(/Initialized empty Git repository/i, {
        timeout: 10000,
      })
      await button('Preview').click()
      await button('Open preview').click()
      await expect(page.frameLocator('iframe').locator('body')).toContainText(
        'Hello from the PTY',
        { timeout: 15000 },
      )
      await button('Git').click()
      await button('Stage index.js').click()
      await expect(button('Unstage index.js')).toBeVisible()
      await button('Staged').click()
      await expect(page.locator('.git-pane pre')).toContainText('Hello from the PTY')
      await page.getByLabel('Commit message').fill('Save PTY fixture')
      await button('Commit').click()
      await button('History').click()
      await expect(page.locator('.git-pane pre')).toContainText('Save PTY fixture')
      await button('Back to home').click()
      await button('Workspace actions · ' + name).click()
      await button('Suspend').click()
      await expect(page.getByText('suspended', { exact: true })).toBeVisible({ timeout: 20000 })
      await button('Workspace actions · ' + name).click()
      const read = page.waitForResponse(
        (r) =>
          r.request().method() === 'GET' &&
          new URL(r.url()).searchParams.get('path') === 'index.js' &&
          r.ok(),
        { timeout: 95000 },
      )
      await button('Resume').click()
      await expect(editor).toContainText('Hello from the PTY', { timeout: 95000 })
      expect((await (await read).json()).content).toContain('Hello from the PTY')
      await button('Back to home').click()
      await expect(button('Workspace actions · ' + name)).toBeVisible()
      expect(errors).toEqual([])
    } finally {
      // Remove only the unique workspace belonging to this test's new local identity.
      await page.evaluate(async (name) => {
        const { csrf } = await fetch('/api/v1/session').then((r) => r.json())
        const { workspaces } = await fetch('/api/v1/workspaces').then((r) => r.json())
        const workspace = workspaces.find((w: { name: string }) => w.name === name)
        if (!workspace) return
        const r = await fetch('/api/v1/workspaces/' + encodeURIComponent(workspace.id), {
          method: 'DELETE',
          body: JSON.stringify({ name }),
          headers: { 'X-CSRF-Token': csrf, 'content-type': 'application/json' },
        })
        if (!r.ok) throw new Error('Failed to clean up the Docker test workspace.')
      }, name)
    }
  })
}
