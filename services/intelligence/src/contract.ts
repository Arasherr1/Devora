export type Mode = 'auto' | 'fast' | 'pro' | 'private' | 'byok'
export type Intent = 'chat' | 'agent'
export type State =
  | 'queued'
  | 'planning'
  | 'awaiting_approval'
  | 'executing'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'restored'
export interface NewTask {
  mode: Mode
  intent: Intent
  prompt: string
  file?: string
}
export interface Activity {
  state: State
  at: string
  detail: string
}
export interface Summary extends NewTask {
  id: string
  state: State
  model: string
  created: string
}
export interface Task extends Summary {
  activity: Activity[]
  output: string
  diff: string | null
  canRestore: boolean
  units: number
}
export interface Overview {
  tasks: Summary[]
  budget: { used: number; limit: number }
  modes: { mode: Mode; available: boolean; agent: boolean }[]
  model?: string
  provider: 'mock' | 'self-hosted' | 'unavailable'
}
export interface ContextPage {
  entries: { name: string; path: string; kind: 'file' | 'directory' }[]
  nextOffset: number | null
}
