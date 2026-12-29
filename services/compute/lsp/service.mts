// Single-document LSP subset. The compiler sees the open buffer and pinned
// standard library declarations only. It never loads project plugins or configs.
import ts from 'typescript'
import { Buffer } from 'node:buffer'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const lib = dirname(fileURLToPath(import.meta.resolve('typescript')))
const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  noEmit: true,
  allowJs: true,
  checkJs: true,
  types: [],
  skipLibCheck: true,
  jsx: ts.JsxEmit.Preserve,
  allowNonTsExtensions: true,
}
type State = { uri: string; version: number; text: string; file: string }
type ObjectMap = Record<string, unknown>

function isObject(input: unknown): input is ObjectMap {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
}
function isText(value: unknown): value is string {
  return typeof value === 'string' && Buffer.byteLength(value) <= 128 * 1024
}
function documentFile(uri: unknown, language: string) {
  if (typeof uri !== 'string' || uri.length > 4096 || !uri.startsWith('file:///workspace/')) return
  const extension = uri.match(/\.(tsx?|[mc]ts|jsx?|[mc]js)$/i)?.[1].toLowerCase()
  if (!extension || language !== (extension.includes('t') ? 'typescript' : 'javascript')) return
  let path
  try {
    path = decodeURIComponent(uri.slice('file:///workspace/'.length))
  } catch {
    return
  }
  if (
    path.includes('\\') ||
    path.includes('\0') ||
    path.split('/').some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')
  )
    return
  return '/workspace/document.' + extension
}
function available(file: string) {
  return dirname(file) === lib && /^lib\.(?:[a-z0-9.]+\.)?d\.ts$/.test(file.slice(lib.length + 1))
}
function create(getDocument: () => State | undefined) {
  const readFile = (file: string) => {
    const doc = getDocument()
    if (doc?.file === file) return doc.text
    if (available(file)) return ts.sys.readFile(file)
  }
  return ts.createLanguageService({
    getCompilationSettings: () => options,
    getScriptFileNames: () => (getDocument() ? [getDocument()!.file] : []),
    getScriptVersion: (file) =>
      getDocument()?.file === file ? String(getDocument()?.version) : '0',
    getScriptSnapshot: (file) => {
      const text = readFile(file)
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
    },
    getCurrentDirectory: () => '/workspace',
    getDefaultLibFileName: () => join(lib, ts.getDefaultLibFileName(options)),
    fileExists: (file) =>
      getDocument()?.file === file || (available(file) && ts.sys.fileExists(file)),
    readFile,
    readDirectory: () => [],
    directoryExists: (dir) => dir === lib || dir === '/workspace',
  })
}
const kinds: Record<string, number> = {
  method: 2,
  function: 3,
  property: 10,
  class: 7,
  interface: 8,
  keyword: 14,
  const: 21,
  var: 6,
  let: 6,
}

export function languageService(language: string) {
  let doc: State | undefined
  let initialized = false
  let closed = false
  let service = create(() => doc)
  function diagnostics(current: State) {
    const source = service.getProgram()!.getSourceFile(current.file)!
    const position = (at: number) => source.getLineAndCharacterOfPosition(at)
    const errors = [
      ...service.getSyntacticDiagnostics(current.file),
      ...service.getSemanticDiagnostics(current.file),
    ]
    const items = errors.slice(0, 100).map((e) => ({
      message: ts.flattenDiagnosticMessageText(e.messageText, '\n').slice(0, 512),
      source: 'TypeScript',
      code: e.code,
      severity: e.category === ts.DiagnosticCategory.Error ? 1 : 2,
      range: { start: position(e.start ?? 0), end: position((e.start ?? 0) + (e.length ?? 0)) },
    }))
    return {
      jsonrpc: '2.0',
      method: 'textDocument/publishDiagnostics',
      params: { uri: current.uri, version: current.version, diagnostics: items },
    }
  }
  return (input: unknown): ObjectMap | undefined => {
    if (!isObject(input) || input.jsonrpc !== '2.0' || typeof input.method !== 'string') return
    const { method, id, params } = input
    const request = Number.isSafeInteger(id)
    if (id !== undefined && !request) return
    const error = (code: number, message: string) =>
      request ? { jsonrpc: '2.0', id, error: { code, message } } : undefined
    const result = (result: unknown) => ({ jsonrpc: '2.0', id, result })
    const invalid = () => error(-32602, 'Invalid parameters')
    if (method === 'initialize' && request && !initialized) {
      initialized = true
      return result({
        capabilities: { textDocumentSync: 1, completionProvider: { triggerCharacters: ['.'] } },
      })
    }
    if (!initialized || closed) return error(-32002, 'Server not initialized')
    if (method === 'initialized' || method === '$/cancelRequest') return
    if (method === 'shutdown' && request) {
      service.dispose()
      closed = true
      return result(null)
    }
    if (!isObject(params) || !isObject(params.textDocument)) return invalid()
    const { uri, version, text, languageId } = params.textDocument
    if (method === 'textDocument/didOpen' && !request) {
      const file = documentFile(uri, language)
      if (
        doc ||
        !file ||
        languageId !== language ||
        typeof uri !== 'string' ||
        !isText(text) ||
        typeof version !== 'number' ||
        !Number.isSafeInteger(version)
      )
        return
      doc = { file, uri, version, text }
      return diagnostics(doc)
    }
    if (!doc || uri !== doc.uri) return invalid()
    switch (method) {
      case 'textDocument/didChange': {
        const changes = params.contentChanges
        if (
          request ||
          typeof version !== 'number' ||
          !Number.isSafeInteger(version) ||
          version <= doc.version ||
          !Array.isArray(changes) ||
          changes.length !== 1 ||
          !isObject(changes[0]) ||
          changes[0].range !== undefined ||
          !isText(changes[0].text)
        )
          return invalid()
        doc = { ...doc, text: changes[0].text, version }
        return diagnostics(doc)
      }
      case 'textDocument/didClose':
        if (request) return invalid()
        doc = undefined
        service.dispose()
        service = create(() => doc)
        return {
          jsonrpc: '2.0',
          method: 'textDocument/publishDiagnostics',
          params: { uri, diagnostics: [] },
        }
      case 'textDocument/completion': {
        if (!request || !isObject(params.position)) return invalid()
        const { line, character } = params.position
        if (
          typeof line !== 'number' ||
          typeof character !== 'number' ||
          !Number.isSafeInteger(line) ||
          !Number.isSafeInteger(character) ||
          line < 0 ||
          character < 0
        )
          return invalid()
        const source = service.getProgram()!.getSourceFile(doc.file)!
        const lines = source.getLineStarts()
        if (
          line >= lines.length ||
          character >= (lines[line + 1] ?? doc.text.length + 1) - lines[line]
        )
          return invalid()
        const offset = lines[line] + character
        const entries =
          service.getCompletionsAtPosition(doc.file, offset, {
            includeCompletionsForModuleExports: false,
          })?.entries ?? []
        const prefix =
          doc.text
            .slice(0, offset)
            .match(/[\w$]*$/)?.[0]
            .toLowerCase() ?? ''
        const matches = entries.filter(
          (item) => item.name.length <= 128 && item.name.toLowerCase().startsWith(prefix),
        )
        return result({
          isIncomplete: matches.length > 100,
          items: matches
            .slice(0, 100)
            .map((item) => ({ label: item.name, kind: kinds[item.kind] ?? 1 })),
        })
      }
      default:
        return error(-32601, 'Unsupported method')
    }
  }
}
