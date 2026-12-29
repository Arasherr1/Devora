import { z } from 'zod'
import { branch } from './runtime.ts'
export const createSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    profile: z.enum(['small', 'standard', 'large']).default('standard'),
    template: z
      .enum([
        'blank',
        'static',
        'node',
        'typescript',
        'python',
        'go',
        'rust',
        'fastapi',
        'next',
        'react',
      ])
      .default('blank'),
    repository: z
      .string()
      .max(255)
      .regex(/^https:\/\/github\.com\/[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/)
      .optional(),
    branch: branch.optional(),
    repoId: z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/)
      .optional(),
  })
  .strict()
export type Creation = z.infer<typeof createSchema>
const pkg = (scripts: Record<string, string>, dependencies: Record<string, string> = {}) =>
  JSON.stringify({ private: true, type: 'module', scripts, dependencies }, null, 2) + '\n'
export const templates: Record<Creation['template'], Record<string, string>> = {
  blank: {},
  static: {
    'index.html': `<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>My project</title>
  <link rel="stylesheet" href="style.css">
  <main>
    <h1>Hello, Devora.</h1>
    <p>Develop anywhere.</p>
    <button>Click me</button>
  </main>
  <script src="app.js"></script>
</html>
`,
    'style.css':
      'body { background: #17171d; color: #ececf3; font: 18px system-ui; padding: 8vw; }\nbutton { padding: 12px; background: #b7a6ff; border: none; border-radius: 8px; }\n',
    'app.js':
      "const button = document.querySelector('button')\nbutton.onclick = () => { button.textContent = 'It works!' }\n",
  },
  node: {
    'package.json': pkg({ start: 'node index.js', test: 'node --test' }),
    'index.js':
      "import { createServer } from 'node:http'\n\ncreateServer((req, res) => {\n  res.end('Hello, Devora!')\n}).listen(3000, '127.0.0.1')\n",
  },
  typescript: {
    'package.json': pkg({ start: 'node index.ts' }),
    'index.ts': "const greet = (name: string) => 'Hello, ' + name\nconsole.log(greet('Devora'))\n",
  },
  python: { 'main.py': 'print("Hello, Devora!")\n' },
  go: {
    'go.mod': 'module example.local/hello\n\ngo 1.26\n',
    'main.go': 'package main\n\nimport "fmt"\n\nfunc main() { fmt.Println("Hello, Devora!") }\n',
  },
  rust: {
    'Cargo.toml': '[package]\nname = "hello"\nversion = "0.1.0"\nedition = "2024"\n',
    'src/main.rs': 'fn main() { println!("Hello, Devora!"); }\n',
  },
  fastapi: {
    'requirements.txt': 'fastapi[standard]==0.135.1\n',
    'main.py':
      'from fastapi import FastAPI\n\napp = FastAPI()\n\n@app.get("/")\ndef home():\n    return {"hello": "Devora"}\n',
  },
  react: {
    'package.json': pkg(
      { dev: 'vite' },
      { react: '19.3.1', 'react-dom': '19.3.1', vite: '8.0.12' },
    ),
    'index.html': '<div id="root"></div>\n<script type="module" src="/main.jsx"></script>\n',
    'main.jsx':
      "import React from 'react'\nimport { createRoot } from 'react-dom/client'\n\ncreateRoot(document.getElementById('root')).render(<h1>Hello, Devora!</h1>)\n",
  },
  next: {
    'package.json': pkg(
      { dev: 'next dev' },
      { next: '16.2.6', react: '19.3.1', 'react-dom': '19.3.1' },
    ),
    'pages/index.jsx': 'export default function Home() { return <h1>Hello, Devora!</h1> }\n',
  },
}
