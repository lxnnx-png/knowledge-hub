export type Status = 'queued' | 'processing' | 'ready' | 'failed' | 'deleting'
export type Page = 'dashboard' | 'import' | 'library' | 'chat' | 'settings'
export type Metadata = {
  title: string; category: string; tags: string[]; document_date: string | null
  valid_from: string | null; valid_to: string | null
}
export type Doc = Metadata & {
  id: string; source_id: string; parent_id: string | null; filename: string; extension: string
  source: string; imported_at: string; outdated: boolean; version: number; status: Status
  progress: number; error: string | null; chunks: number; replaces_id: string | null
}
export type Detail = Doc & {
  browser_original: boolean
  email: Partial<{ subject: string; sender: string; to: string; cc: string; date: string; attachments: string[]; attachment_notes: string[] }>
  attachments: { id: string; title: string; status: Status }[]
}
export type Source = {
  number: number; document_id: string; title: string; extension: string; page: number | null
  position: number; document_date: string | null; valid_from: string | null; valid_to: string | null
  outdated: boolean; expired: boolean; version: number
  text?: string | null
}
export type Message = { id: number | string; role: 'user' | 'assistant'; content: string; sources: Source[] }
export type Conversation = { id: string; title: string; updated_at: string; folder_id: string | null }
export type ChatFolder = { id: string; name: string }

export function sourceLocation(source: Source) {
  return source.page != null ? 'Seite ' + source.page : 'Abschnitt ' + source.position
}

export function originalInBrowser(id: string, page?: number | string | null) {
  const fragment = page != null && /^\d+$/.test(String(page)) && Number(page) > 0 ? '#page=' + page : ''
  return '/api/documents/' + encodeURIComponent(id) + '/original?inline=true' + fragment
}
export type Configuration = {
  release: { version: string; updated_at: string }
  search_mode: 'legacy' | 'fulltext' | 'vector' | 'hybrid'
  search_embedding: 'all' | 'e5' | 'bge'
  reranking: boolean; reranker_installed: boolean
  provider: 'openai' | 'openai_public' | 'ollama'; address: string; port: number | null; model: string
  has_api_key: boolean; dgx_status: string; embedding_model: string; chunk_size: number
  embedding_address: string; neighbor_chunks: boolean
  overlap: number; results: number; recency: number; ocr_enabled: boolean
  ocr_languages: string; ocr_dpi: number; system_prompt: string
}
export type Dashboard = {
  documents: number | null; emails: number | null; chunks: number | null; vectors: number | null
  original_bytes: number | null; model_bytes: number; disk_total: number; disk_free: number
  ready: number | null; pending: number | null; failed: number | null
  qdrant: boolean; postgres: boolean; embedding: boolean; dgx: string; dgx_at: string | null
  embedding_model: string
}

export const emptyMetadata: Metadata = {
  title: '', category: '', tags: [], document_date: null, valid_from: null, valid_to: null,
}
export const statusLabel: Record<Status, string> = {
  queued: 'Warteschlange', processing: 'In Verarbeitung', ready: 'Indexiert', failed: 'Fehlgeschlagen', deleting: 'Wird gelöscht',
}

export function formattedDate(value: string | null | undefined) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(new Date(value.length === 10 ? value + 'T12:00:00' : value))
}

export function number(value: number | null | undefined) {
  return value == null ? '—' : new Intl.NumberFormat('de-DE').format(value)
}

export function bytes(value: number | null | undefined) {
  if (value == null) return '—'
  if (value === 0) return '0 B'
  const unit = Math.min(3, Math.floor(Math.log(value) / Math.log(1024)))
  return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 }).format(value / 1024 ** unit)
    + ' ' + ['B', 'KiB', 'MiB', 'GiB'][unit]
}

export function navigate(page: Page, query?: Record<string, string>) {
  window.location.hash = '/' + page + (query ? '?' + new URLSearchParams(query).toString() : '')
}

export function explain(error: unknown) {
  return error instanceof Error ? error.message : 'Die Anfrage ist fehlgeschlagen.'
}

export async function responseError(response: Response) {
  const data = await response.json().catch(() => ({}))
  if (typeof data.detail === 'string') return new Error(data.detail)
  if (Array.isArray(data.detail)) return new Error('Prüfe die Eingaben. Mindestens ein Feld ist ungültig.')
  return new Error('Die Anfrage ist fehlgeschlagen (' + response.status + ').')
}

export async function api<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { 'X-KH-Request': '1' }
  if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  const response = await fetch('/api' + path, {
    method, headers, signal, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  })
  if (!response.ok) {
    if (response.status === 401 && path !== '/login' && path !== '/session') window.dispatchEvent(new Event('kh-logout'))
    throw await responseError(response)
  }
  return response.json() as Promise<T>
}

export async function copyText(value: string) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(value)
  const field = document.createElement('textarea')
  field.value = value
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.append(field)
  field.select()
  const copied = document.execCommand('copy')
  field.remove()
  if (!copied) throw new Error('Kopieren ist in diesem Browser nicht verfügbar.')
}
