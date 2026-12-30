// Offline, synthetic single-function exercises only. Keep guest code out of
// Node, Core, the repository, shell, and any workspace runtime.
import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten'
import ts from 'typescript'
import type { Edit } from './cases.ts'

const target = ts.ScriptTarget.ES2022
const options: ts.CompilerOptions = {
  target,
  module: ts.ModuleKind.ESNext,
  strict: true,
  skipLibCheck: true,
  types: [],
  lib: ['lib.es2022.d.ts'],
  noEmit: true,
  noResolve: true,
}
const file = 'sample.ts'
const printer = ts.createPrinter({ removeComments: true })
function checkTypes(source: ts.SourceFile) {
  const host = ts.createCompilerHost(options)
  const read = host.readFile
  // Permit the fixed compiler libraries only. Never resolve guest modules.
  const root = ts.getDefaultLibFilePath(options).replace(/lib\.es2022\.full\.d\.ts$/, '')
  host.readFile = (path) =>
    path.startsWith(root) && /^lib\.[\w.]+\.d\.ts$/.test(path.slice(root.length))
      ? read(path)
      : undefined
  host.fileExists = (path) => path === file || host.readFile(path) !== undefined
  host.getSourceFile = (path, version) => {
    if (path === file) return source
    const text = host.readFile(path)
    return text === undefined ? undefined : ts.createSourceFile(path, text, version)
  }
  const program = ts.createProgram([file], options, host)
  return ts.getPreEmitDiagnostics(program).length === 0
}

function parse(code: string, typed: boolean) {
  const source = ts.createSourceFile(typed ? file : 'sample.js', code, target, true)
  const [fn] = source.statements
  if (
    source.statements.length !== 1 ||
    !ts.isFunctionDeclaration(fn) ||
    fn.name?.text !== 'f' ||
    !fn.body ||
    fn.modifiers?.length ||
    fn.asteriskToken ||
    /@ts-|\/\/\//i.test(code)
  )
    return
  const print = (n: ts.Node) => printer.printNode(ts.EmitHint.Unspecified, n, source)
  return {
    source,
    signature: [...fn.parameters, ...(fn.type ? [fn.type] : [])].map(print).join('|'),
    body: print(fn.body),
  }
}

export async function gradeEdit(c: Edit & { file: string }, code: string) {
  if (!code || code.length > 16384) return 'compile'
  const typed = c.file.endsWith('.ts')
  const parsed = parse(code, typed)
  if (!parsed || (typed && !checkTypes(parsed.source))) return 'compile'
  const js = typed
    ? ts.transpileModule(code, {
        fileName: file,
        compilerOptions: { target, module: ts.ModuleKind.ESNext },
      }).outputText
    : code
  const vm = await getQuickJS()
  for (const [args, expected] of c.tests) {
    // One disposable WASM runtime per assertion, no host bindings, no loader.
    const ctx = vm.newContext()
    try {
      ctx.runtime.setMemoryLimit(4 * 1024 * 1024)
      ctx.runtime.setMaxStackSize(256 * 1024)
      ctx.runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 100))
      const compiled = ctx.evalCode('"use strict";\n' + js)
      if (compiled.error) {
        compiled.error.dispose()
        return 'compile'
      }
      compiled.value.dispose()
      const result = ctx.evalCode('JSON.stringify(f(' + args + '))')
      if (result.error) {
        result.error.dispose()
        return 'behavior'
      }
      try {
        if (
          ctx.typeof(result.value) !== 'string' ||
          ctx.getString(result.value) !== JSON.stringify(expected)
        )
          return 'behavior'
      } finally {
        result.value.dispose()
      }
    } finally {
      ctx.dispose()
    }
  }
  if (typed && parsed.signature !== parse(c.source, true)?.signature) return 'signature'
  if (c.shape && !c.shape.test(parsed.body)) return 'shape'
  return 'pass'
}

export function normalize(value: string) {
  return value.trim().replace(/[۰-۹٠-٩]/g, (n) => String(n.charCodeAt(0) & 15))
}
