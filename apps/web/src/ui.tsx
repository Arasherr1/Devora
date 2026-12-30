import { useLayoutEffect, useRef, type ReactNode, type ButtonHTMLAttributes } from 'react'
import {
  X,
  LoaderCircle,
  ChevronDown,
  FileText,
  FileCode2,
  FileJson,
  Image,
  Folder,
  FolderOpen,
  TerminalSquare,
  type LucideIcon,
} from 'lucide-react'
import { t } from './i18n'
import type { Workspace } from './api'
export function Brand() {
  return (
    <span className="brand">
      <img width="33" height="33" src="/devora.svg" alt="" />
      {t.name}
    </span>
  )
}
export function IconButton({
  icon: Icon,
  label,
  ...rest
}: { icon: LucideIcon; label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      aria-label={label}
      title={label}
      className={'icon ' + (rest.className ?? '')}
    >
      <Icon aria-hidden />
    </button>
  )
}
export function Loading() {
  return (
    <div className="center muted" role="status">
      <LoaderCircle className="spin" />
      {t.loading}
    </div>
  )
}
export function ErrorText({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="error">
      {message}
    </p>
  ) : null
}
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const d = ref.current!
    // Close before React detaches the dialog so the browser can restore focus.
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(evt) => {
        evt.preventDefault()
        onClose()
      }}
    >
      <div className="row between">
        <h2>{title}</h2>
        <IconButton icon={X} label={t.close} onClick={onClose} />
      </div>
      {children}
    </dialog>
  )
}
export function Status({ state }: { state: string }) {
  return (
    <span className={'status ' + state}>
      <span className="status-dot" />
      {state}
    </span>
  )
}
const marks = {
  blank: '>_',
  static: '<>',
  node: 'JS',
  typescript: 'TS',
  python: 'Py',
  fastapi: '⚡',
  rust: 'Rs',
  react: '⚛',
  next: 'N',
  go: 'Go',
}
export function TemplateIcon({ kind }: { kind: Workspace['template'] }) {
  return (
    <span aria-hidden className={'template-icon ' + kind}>
      {marks[kind]}
    </span>
  )
}
export function FileIcon({
  path,
  folder,
  expanded,
}: {
  path: string
  folder?: boolean
  expanded?: boolean
}) {
  if (folder) return expanded ? <FolderOpen className="folder" /> : <Folder className="folder" />
  const ext = path.split('.').at(-1)?.toLowerCase() ?? ''
  if (['ts', 'js', 'tsx', 'jsx', 'py', 'rs', 'go', 'md', 'css'].includes(ext))
    return (
      <span aria-hidden className={'file-ext ' + ext}>
        {ext.slice(0, 2)}
      </span>
    )
  const Icon = ['html', 'svg'].includes(ext)
    ? FileCode2
    : ext === 'json'
      ? FileJson
      : ['png', 'jpg', 'jpeg', 'gif'].includes(ext)
        ? Image
        : ext === 'sh'
          ? TerminalSquare
          : FileText
  return <Icon aria-hidden className={'file-icon ' + ext} />
}
export function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: Record<string, string>
  onChange: (key: string) => void
}) {
  return (
    <label>
      {label}
      <span className="select">
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          {Object.entries(options).map(([v, name]) => (
            <option value={v} key={v}>
              {name}
            </option>
          ))}
        </select>
        <ChevronDown />
      </span>
    </label>
  )
}
