// The node proxy translates bounded WebSocket messages to one compact JSON
// line per message. This process is started only by exec inside a workspace.
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import process from 'node:process'
import { languageService } from './service.mts'

const language = process.argv[2]
if (language !== 'typescript' && language !== 'javascript') process.exit(2)
const handle = languageService(language)
const input = createInterface({ input: process.stdin, terminal: false })
try {
  for await (const line of input) {
    const request = JSON.parse(line)
    if (request?.method === 'exit') break
    const response = handle(request)
    if (!response) continue
    if (!process.stdout.write(JSON.stringify(response) + '\n')) await once(process.stdout, 'drain')
  }
} catch {
  // Never log source or protocol buffers from untrusted clients.
  process.exit(1)
} finally {
  input.close()
}
