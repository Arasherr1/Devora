import console from 'node:console'
import process from 'node:process'
// Small offline guard for the index. Print paths only, never matching lines.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const patterns = [
  /-----BEGIN (?:OPENSSH |EC |RSA |DSA |ENCRYPTED )?PRIVATE KEY-----/,
  /(?:gh[pousr]_[a-zA-Z0-9]{36,}|github_pat_[a-zA-Z0-9_]{70,}|AKIA[A-Z0-9]{16})/,
  /(?:sk-proj-|sk-ant-|xox[baprs]-)[\w-]{30,}/,
  /(?:postgres(?:ql)?|redis):\/\/[^:\s]+:[^<$@\s]{8,}@/i,
]
let count = 0
for (const path of execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)) {
  const bytes = readFileSync(path)
  if (bytes.includes(0)) continue
  if (patterns.some((p) => p.test(bytes.toString('utf8')))) {
    console.error('Potential credential in ' + path)
    count++
  }
}
if (count) process.exitCode = 1
else console.log('Tracked text files passed credential pattern scan')
