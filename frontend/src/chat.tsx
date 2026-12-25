import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Check, Copy as CopyIcon, Ellipsis, FileText, FolderInput, ListFilter, LoaderCircle, PanelLeftOpen, Pencil, Sparkles, Square, Trash2, Zap, BookOpen } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { api, copyText, explain, formattedDate, navigate, responseError, sourceLocation, type ChatFolder, type Configuration,
  type Conversation, type Doc, type Message, type Source } from './api'
import { DocumentModal } from './library'
import { FolderEditor, MoveConversation, RenameConversation } from './chat-folders'
import { ChatHistory, unfiled } from './chat-history'
import { normalizeChatMath, remarkChatSources } from './chat-math'
import { SourceButton } from './source-button'
import { Button, Empty, IconButton, Loading, Modal, Notice } from './ui'

function Copy({ text, title = 'Antwort kopieren' }: { text: string; title?: string }) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return <IconButton label={copied ? 'Kopiert' : failed ? 'Kopieren fehlgeschlagen' : title}
    onClick={async () => {
      try { await copyText(text); setCopied(true); setFailed(false) }
      catch { setFailed(true) }
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => { setCopied(false); setFailed(false) }, 1800)
    }}>{copied ? <Check size={16} /> : <CopyIcon size={16} />}</IconButton>
}

function MessageBody({ message, typing, status, onSource }: {
  message: Message; status: string; typing: boolean; onSource: (source: Source, trigger: HTMLButtonElement) => void
}) {
  if (message.role === 'user') return <article className="user-message"><p>{message.content}</p></article>
  return <article className="assistant-message">
    <div className="assistant-name"><div className="assistant-avatar"><Sparkles size={16} /></div><strong>Knowledge Hub</strong>
      {typing && <LoaderCircle size={15} className="spinner" />}</div>
    {message.content ? <div className="markdown"><Markdown
      remarkPlugins={[remarkGfm, remarkMath, [remarkChatSources, message.sources.map(source => source.number)]]}
      rehypePlugins={[[rehypeKatex, { trust: false, maxExpand: 100, maxSize: 20 }]]} skipHtml components={{
      img: ({ alt }) => <span>{alt}</span>,
      a: ({ href, children }) => {
        const source = message.sources.find(item => href === '#quelle-' + item.number)
        return source ? <SourceButton className="citation" source={source} onOpen={onSource}>{children}</SourceButton> : <span>{children}</span>
      },
      table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
      pre: ({ children, node }) => {
        const code = node?.children.find(child => child.type === 'element')
        const raw = code?.type === 'element' ? code.children.map(child => child.type === 'text' ? child.value : '').join('') : ''
        return <div className="code-block"><div><span>Code</span><Copy text={raw} title="Code kopieren" /></div><pre>{children}</pre></div>
      },
    }}>{normalizeChatMath(message.content)}</Markdown></div> : <p className="answer-loading" role="status">{status}</p>}
    {!!message.sources.length && <div className="sources"><strong>Quellen</strong><div>
      {message.sources.map(source => <SourceButton className="source-card" key={source.number} source={source} onOpen={onSource}>
        <span className="source-number">{source.number}</span><span className="source-content"><b>{source.title}</b><small>
          {[source.document_date && formattedDate(source.document_date), sourceLocation(source),
            source.outdated ? 'Überholt' : source.expired ? 'Abgelaufen' : ''].filter(Boolean).join(' · ')}</small></span><FileText size={14} /></SourceButton>)}
    </div></div>}
    {!typing && message.content && <Copy text={message.content} />}
  </article>
}

type StreamEvent = { type: 'status'; value: string } | { type: 'sources'; value: Source[] } | { type: 'token'; value: string } |
  { type: 'error'; value: { message: string; saved: boolean } } | { type: 'done' }

const collapsedProjectsKey = 'kh-chat-collapsed-projects'

function savedCollapsedProjects() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(collapsedProjectsKey) ?? '[]')
    return new Set<string>(Array.isArray(saved) ? saved.filter(item => typeof item === 'string') : [])
  } catch {
    return new Set<string>()
  }
}

function ConversationActions({ disabled, canMove, onMove, onRename, onDelete }: {
  disabled: boolean; canMove: boolean; onMove: () => void; onRename: () => void; onDelete: () => void
}) {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])
  return <div ref={menu} className="chat-actions" onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false)
  }} onKeyDown={event => {
    if (event.key === 'Escape' && open) { setOpen(false); trigger.current?.focus() }
  }}>
    <button ref={trigger} type="button" className="icon-button" aria-label="Aktionen zur Unterhaltung"
      title="Aktionen zur Unterhaltung" aria-expanded={open} disabled={disabled}
      onClick={() => setOpen(previous => !previous)}><Ellipsis size={19} /></button>
    {open && <div className="chat-actions-menu">
      <button type="button" disabled={disabled} onClick={() => { setOpen(false); onRename() }}>
        <Pencil size={16} />Umbenennen
      </button>
      <button type="button" disabled={!canMove || disabled} onClick={() => { setOpen(false); onMove() }}>
        <FolderInput size={16} />Verschieben
      </button>
      <button type="button" className="danger-text" disabled={disabled} onClick={() => { setOpen(false); onDelete() }}>
        <Trash2 size={16} />Löschen
      </button>
    </div>}
  </div>
}

export function Chat({ initialId }: { initialId: string | null }) {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [folders, setFolders] = useState<ChatFolder[]>([])
  const [draftFolder, setDraftFolder] = useState<string>()
  const [collapsedProjects, setCollapsedProjects] = useState(savedCollapsedProjects)
  const [historyOpen, setHistoryOpen] = useState(false)
  const historyTrigger = useRef<HTMLButtonElement>(null)
  const [folderEditor, setFolderEditor] = useState<'new' | ChatFolder>()
  const [moving, setMoving] = useState(false)
  const [renaming, setRenaming] = useState<Conversation>()
  const [dropSaving, setDropSaving] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [config, setConfig] = useState<Configuration>()
  const [loading, setLoading] = useState(true)
  const [threadLoading, setThreadLoading] = useState(false)
  const [question, setQuestion] = useState('')
  const [depth, setDepth] = useState<'fast' | 'deep'>('fast')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [filters, setFilters] = useState(false)
  const [selection, setSelection] = useState<Set<string>>()
  const [deletion, setDeletion] = useState<{ ids: string[]; fromHistory: boolean }>()
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [preview, setPreview] = useState<{ id: string; page: string | null; source?: Source }>()
  const sourceTrigger = useRef<HTMLButtonElement>(null)
  const [categories, setCategories] = useState<string[]>([])
  const [docs, setDocs] = useState<Doc[]>([])
  const [allDocs, setAllDocs] = useState(0)
  const [category, setCategory] = useState('')
  const [document, setDocument] = useState('')
  const [docSearch, setDocSearch] = useState('')
  const active = useRef<string | null>(null)
  const request = useRef<AbortController | null>(null)
  const layout = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [showScroll, setShowScroll] = useState(false)

  useEffect(() => {
    try { localStorage.setItem(collapsedProjectsKey, JSON.stringify([...collapsedProjects])) }
    catch { /* The tree stays usable when browser storage is disabled. */ }
  }, [collapsedProjects])

  useEffect(() => {
    const viewport = window.visualViewport
    const element = layout.current
    if (!viewport || !element) return

    // Mobile browsers can shrink the visible viewport without resizing the layout viewport.
    const resize = () => {
      if (viewport.scale === 1) {
        element.style.setProperty('--chat-viewport-height', Math.floor(viewport.height) + 'px')
      } else {
        element.style.removeProperty('--chat-viewport-height')
      }
    }
    resize()
    viewport.addEventListener('resize', resize)
    return () => viewport.removeEventListener('resize', resize)
  }, [])

  async function refreshList() { setConversations(await api<Conversation[]>('/conversations')) }
  useEffect(() => {
    const controller = new AbortController()
    Promise.all([api<Configuration>('/settings', 'GET', undefined, controller.signal),
      api<Conversation[]>('/conversations', 'GET', undefined, controller.signal),
      api<ChatFolder[]>('/chat-folders', 'GET', undefined, controller.signal),
      api<{ categories: string[] }>('/document-facets', 'GET', undefined, controller.signal),
    ]).then(([settings, existing, chatFolders, facets]) => {
      setConfig(settings); setConversations(existing); setFolders(chatFolders); setCategories(facets.categories)
    }, problem => { if (!controller.signal.aborted) setError(explain(problem)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => { controller.abort(); request.current?.abort() }
  }, [])
  useEffect(() => {
    if (!filters) return
    const controller = new AbortController()
    const params = new URLSearchParams({ status: 'ready', limit: '100', q: docSearch })
    const timer = window.setTimeout(() => {
      api<{ items: Doc[]; total: number }>('/documents?' + params, 'GET', undefined, controller.signal)
        .then(found => { setDocs(found.items); setAllDocs(found.total) },
          problem => { if (!controller.signal.aborted) setError(explain(problem)) })
    }, 220)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [filters, docSearch])
  useEffect(() => {
    if (initialId === active.current) return
    request.current?.abort()
    request.current = null
    setBusy(false)
    setError(''); setQuestion(''); setPreview(undefined); follow.current = true
    active.current = initialId
    const controller = new AbortController()
    setMessages([])
    setThreadLoading(!!initialId)
    if (initialId) {
      api<Message[]>('/conversations/' + initialId, 'GET', undefined, controller.signal)
        .then(found => { if (!controller.signal.aborted) setMessages(found) },
          problem => { if (!controller.signal.aborted) setError(explain(problem)) })
        .finally(() => { if (!controller.signal.aborted) setThreadLoading(false) })
    }
    return () => controller.abort()
  }, [initialId])
  function scrollToLatest() {
    const transcript = scroll.current
    if (transcript) transcript.scrollTop = transcript.scrollHeight
  }
  useEffect(() => {
    if (follow.current) scrollToLatest()
  }, [messages])

  const publicApi = config?.provider === 'openai_public'
  const ready = !!config?.address && !!config.model && (!publicApi || config.has_api_key)
  const streamId = 'stream'
  const currentConversation = conversations.find(item => item.id === initialId)
  const selectedFolder = folders.find(item => item.id === (initialId ? currentConversation?.folder_id : draftFolder))
  const title = currentConversation?.title ?? (initialId ? 'Unterhaltung' : 'Neuer Chat')
  const filterCount = Number(!!category) + Number(!!document)
  async function send(event: FormEvent) {
    event.preventDefault()
    const value = question.trim()
    if (!value || request.current || busy || threadLoading || deleting || !ready) return
    setStatus(depth === 'deep' ? 'Starte Tiefensuche …' : 'Starte Schnellsuche …')
    setBusy(true); setError(''); follow.current = true
    const controller = new AbortController()
    request.current = controller
    let id = active.current
    let saved = false
    try {
      if (!id) {
        const created = await api<Conversation>('/conversations', 'POST', {
          title: value.slice(0, 65), folder_id: draftFolder ?? null,
        }, controller.signal)
        id = created.id
        active.current = id
        setConversations(previous => [created, ...previous])
        navigate('chat', { id })
      }
      setMessages(previous => [...previous, { id: 'user-' + Date.now(), role: 'user', content: value, sources: [] },
        { id: streamId, role: 'assistant', content: '', sources: [] }])
      setQuestion('')
      const response = await fetch('/api/conversations/' + id + '/answer', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-KH-Request': '1' },
        body: JSON.stringify({ question: value, search_depth: depth, documents: document ? [document] : [], categories: category ? [category] : [] }),
        signal: controller.signal,
      })
      if (response.status === 401) window.dispatchEvent(new Event('kh-logout'))
      if (!response.ok) throw await responseError(response)
      if (!response.body) throw new Error('Der Antwortstream wurde nicht geöffnet.')
      saved = true
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let complete = false
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        buffer += decoder.decode(chunk.value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines.filter(Boolean)) {
          const item = JSON.parse(line) as StreamEvent
          if (item.type === 'error') { saved = item.value.saved; throw new Error(item.value.message) }
          if (item.type === 'status') setStatus(item.value)
          if (item.type === 'done') complete = true
          if (item.type === 'sources' || item.type === 'token') {
            setMessages(previous => previous.map(message => message.id !== streamId ? message : item.type === 'sources'
              ? { ...message, sources: item.value } : { ...message, content: message.content + item.value }))
          }
        }
      }
      if (!complete) throw new Error('Der Antwortstream wurde unterbrochen.')
    } catch (problem) {
      if (request.current !== controller) return
      if (!controller.signal.aborted) setError(explain(problem))
      setMessages(previous => {
        const withoutEmpty = previous.filter(message => message.id !== streamId || !!message.content)
          .map(message => message.id === streamId ? { ...message, content: message.content + '\n\n[Antwort abgebrochen – unvollständig]' } : message)
        return !saved && withoutEmpty.at(-1)?.id.toString().startsWith('user-') ? withoutEmpty.slice(0, -1) : withoutEmpty
      })
      if (!saved) setQuestion(value)
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
        setMessages(previous => previous.map(message => message.id === streamId ? { ...message, id: 'answer-' + Date.now() } : message))
        if (!controller.signal.aborted) void refreshList().catch(() => undefined)
      }
    }
  }
  function confirmDeletion(ids: string[]) {
    setDeleteError('')
    setDeletion({ ids, fromHistory: historyOpen })
    if (historyOpen) setHistoryOpen(false)
  }
  function cancelDeletion() {
    if (deleting) return
    if (deletion?.fromHistory) setHistoryOpen(true)
    setDeletion(undefined)
  }
  async function deleteConversations() {
    if (!deletion || deleting) return
    setDeleting(true); setDeleteError('')
    try {
      const { ids } = await api<{ ids: string[] }>('/conversations/bulk-delete', 'POST', { ids: deletion.ids })
      const removed = new Set(ids)
      setConversations(previous => previous.filter(chat => !removed.has(chat.id)))
      setSelection(undefined)
      setDeletion(undefined)
      if (active.current && removed.has(active.current)) {
        setDraftFolder(undefined)
        navigate('chat')
      }
      if (deletion.fromHistory) setHistoryOpen(true)
    } catch (problem) { setDeleteError(explain(problem)) }
    finally { setDeleting(false) }
  }
  function expandProject(key: string) {
    setCollapsedProjects(previous => {
      if (!previous.has(key)) return previous
      const next = new Set(previous)
      next.delete(key)
      return next
    })
  }
  function applyMove(moved: Conversation) {
    setConversations(previous => previous.map(item => item.id === moved.id ? moved : item))
    expandProject(moved.folder_id ?? unfiled)
  }
  async function dropConversation(id: string, folderId: string | null) {
    if (busy || dropSaving) return
    setDropSaving(true); setError('')
    try {
      applyMove(await api<Conversation>('/conversations/' + id + '/folder', 'PATCH', { folder_id: folderId }))
    } catch (problem) { setError(explain(problem)) }
    finally { setDropSaving(false) }
  }
  function closeHistory() {
    setHistoryOpen(false)
    window.requestAnimationFrame(() => historyTrigger.current?.focus({ preventScroll: true }))
  }
  const history = <ChatHistory folders={folders} conversations={conversations} currentId={initialId}
    collapsed={collapsedProjects} disabled={loading || busy || dropSaving || deleting} onToggle={id => setCollapsedProjects(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })}
    onOpen={id => { closeHistory(); navigate('chat', { id }) }}
    onNew={folderId => { setDraftFolder(folderId); closeHistory(); navigate('chat') }}
    onCreateFolder={() => { setHistoryOpen(false); setFolderEditor('new') }}
    onEditFolder={folder => { setHistoryOpen(false); setFolderEditor(folder) }}
    onMove={dropConversation} selection={selection} onSelect={ids => setSelection(new Set(ids))}
    onToggleSelection={() => setSelection(previous => previous ? undefined : new Set())}
    onDeleteSelection={() => { if (selection?.size) confirmDeletion([...selection]) }} />

  return <div className="card chat-layout" ref={layout}>
    <aside className="chat-history" aria-label="Chatleiste">{history}</aside>
    {historyOpen && <Modal open onClose={closeHistory} className="chat-history-dialog" title="Chats"
      description="Unterhaltungen und Projekte">{history}</Modal>}
    <section className="chat-content">
      <header className="chat-header">
        <button type="button" className="icon-button chat-history-trigger" aria-label="Chats öffnen"
          aria-haspopup="dialog" ref={historyTrigger} onClick={() => setHistoryOpen(true)}><PanelLeftOpen size={19} /></button>
        <div className="chat-title"><h1 title={title}>{title}</h1>
          {(selectedFolder || initialId) && <p>{selectedFolder?.name ?? 'Ohne Projekt'}</p>}</div>
        <div className="chat-header-actions">
          <Button className="chat-filter-button" variant="secondary" aria-label="Quellenfilter"
            disabled={busy} onClick={() => setFilters(!filters)} aria-expanded={filters}>
            <ListFilter size={17} /><span>Filter</span>{!!filterCount && <small>{filterCount}</small>}</Button>
          {currentConversation && <ConversationActions key={currentConversation.id} disabled={busy || dropSaving || deleting}
            canMove={!!folders.length} onMove={() => setMoving(true)} onRename={() => setRenaming(currentConversation)}
            onDelete={() => confirmDeletion([currentConversation.id])} />}
        </div>
      </header>
      {filters && <div className="chat-filters">
        <label className="field"><span>Kategorie</span><select value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">Alle Kategorien</option>{categories.map(item => <option key={item}>{item}</option>)}</select></label>
        <label className="field"><span>Dokument suchen</span><input type="search" value={docSearch} onChange={event => setDocSearch(event.target.value)} placeholder="Titel oder Text" /></label>
        <label className="field"><span>Dokument</span><select value={document} onChange={event => setDocument(event.target.value)}>
          <option value="">Alle Dokumente</option>{document && !docs.some(doc => doc.id === document) && <option value={document}>Ausgewähltes Dokument</option>}
          {docs.map(doc => <option key={doc.id} value={doc.id}>{doc.title}</option>)}</select>
          {allDocs > docs.length && <small>Grenze die Auswahl über die Suche ein.</small>}</label>
      </div>}
      <div className="chat-scroll" ref={scroll} onScroll={() => {
        const element = scroll.current
        if (!element) return
        follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 110
        setShowScroll(!follow.current)
      }}>
        {loading || threadLoading ? <Loading /> : !messages.length ? <Empty icon={Sparkles} title="Was möchtest du wissen?"
          description="Stelle eine Frage zu deinen importierten Dokumenten und E-Mails." /> :
          <div className="message-list" aria-live="polite">{messages.map(message => <MessageBody key={message.id}
            message={message} status={status} typing={busy && message.id === streamId} onSource={(source, trigger) => {
              sourceTrigger.current = trigger
              setPreview({ id: source.document_id, page: source.page != null ? String(source.page) : null, source })
            }} />)}</div>}
      </div>
    </section>
    <div className="chat-bottom">
      {showScroll && <IconButton label="Zur letzten Antwort" onClick={() => { follow.current = true; scrollToLatest() }}><ArrowDown size={17} /></IconButton>}
      <div className="chat-notices">
        {!loading && !ready && <Notice tone="info">Für KI-Antworten fehlt ein konfiguriertes Sprachmodell. <a href="#/settings">Zu den Einstellungen</a></Notice>}
        {ready && publicApi && <p className="muted">Chatfragen, Gesprächsverlauf und passende Dokumentauszüge werden an die öffentliche Modell-API gesendet.</p>}
        {ready && config?.dgx_status === 'unreachable' && <Notice tone="info">Die letzte Verbindung zum Chatdienst ist fehlgeschlagen. <a href="#/settings">Einstellungen öffnen</a></Notice>}
        {error && <Notice>{error} <a href="#/settings">Einstellungen öffnen</a></Notice>}
      </div>
      <div className="search-depth" role="group" aria-label="Suchmodus für die nächste Frage">
        <button type="button" aria-pressed={depth === 'fast'} onClick={() => setDepth('fast')}
          title="Direkte Antwort aus passenden Textstellen"><Zap size={14} />Schnellsuche</button>
        <button type="button" aria-pressed={depth === 'deep'} onClick={() => setDepth('deep')}
          title="Mehr Quellen, Nachsuche und Antwortprüfung"><BookOpen size={14} />Tiefensuche</button>
      </div>
      <form className="composer" onSubmit={send}>
        <textarea aria-label="Frage eingeben" value={question} onChange={event => setQuestion(event.target.value)}
          placeholder={ready ? 'Frage zu deinem Wissen stellen …' : 'Sprachmodell in den Einstellungen verbinden …'}
          maxLength={8000} disabled={!ready || busy || threadLoading || deleting} rows={2}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} />
        {busy ? <Button type="button" aria-label="Antwort stoppen" onClick={() => request.current?.abort()}><Square size={17} /></Button>
          : <Button type="submit" aria-label="Frage senden" disabled={!ready || !question.trim() || threadLoading || deleting}><ArrowUp size={19} /></Button>}
      </form>
    </div>
    {preview && <DocumentModal key={preview.id + ':' + preview.page} id={preview.id} page={preview.page} source={preview.source}
      onOpenDocument={(id, page) => setPreview({ id, page, source: id === preview.id ? preview.source : undefined })}
      onClose={() => {
        setPreview(undefined)
        window.requestAnimationFrame(() => sourceTrigger.current?.focus({ preventScroll: true }))
      }} />}
    {folderEditor && <FolderEditor folder={folderEditor === 'new' ? undefined : folderEditor} onClose={() => setFolderEditor(undefined)}
      onSave={folder => {
        setFolders(previous => [...previous.filter(item => item.id !== folder.id), folder].sort((a, b) => a.name.localeCompare(b.name)))
        expandProject(folder.id)
        setFolderEditor(undefined)
      }}
      onDelete={id => {
        setFolders(previous => previous.filter(item => item.id !== id))
        setConversations(previous => previous.map(item => item.folder_id === id ? { ...item, folder_id: null } : item))
        if (draftFolder === id) setDraftFolder(undefined)
        expandProject(unfiled)
        setFolderEditor(undefined)
      }} />}
    {moving && currentConversation && <MoveConversation key={currentConversation.id} conversation={currentConversation} folders={folders}
      onClose={() => setMoving(false)} onMove={moved => {
        applyMove(moved)
        setMoving(false)
      }} />}
    {renaming && <RenameConversation conversation={renaming} onClose={() => setRenaming(undefined)} onSave={renamed => {
      setConversations(previous => previous.map(chat => chat.id === renamed.id ? renamed : chat))
      setRenaming(undefined)
    }} />}
    {deletion && <Modal open onClose={cancelDeletion}
      title={deletion.ids.length === 1 ? 'Unterhaltung löschen?' : `${deletion.ids.length} Unterhaltungen löschen?`}
      description="Die Nachrichten und Quellenverweise werden endgültig gelöscht.">
      {deleteError && <Notice>{deleteError}</Notice>}
      <div className="modal-footer"><Button variant="secondary" disabled={deleting} onClick={cancelDeletion}>Abbrechen</Button>
        <Button variant="danger" busy={deleting} onClick={deleteConversations}>Löschen</Button></div>
    </Modal>}
  </div>
}
