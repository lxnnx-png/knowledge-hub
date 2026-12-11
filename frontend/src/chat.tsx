import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Check, Copy as CopyIcon, FileText, ListFilter, LoaderCircle, MessageSquare, Plus, Sparkles, Square, Trash2 } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api, copyText, explain, formattedDate, navigate, responseError, type Configuration,
  type Conversation, type Doc, type Message, type Source } from './api'
import { DocumentModal } from './library'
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

function MessageBody({ message, typing, onSource }: {
  message: Message; typing: boolean; onSource: (source: Source, trigger: HTMLButtonElement) => void
}) {
  if (message.role === 'user') return <article className="user-message"><p>{message.content}</p></article>
  const markdown = message.content.replace(/\[([1-9][0-9]*)\](?!\()/g, (original, number: string) => {
    const source = message.sources.find(item => item.number === Number(number))
    return source ? `[${number}](#quelle-${source.number})` : original
  })
  return <article className="assistant-message">
    <div className="assistant-name"><div className="assistant-avatar"><Sparkles size={16} /></div><strong>Knowledge Hub</strong>
      {typing && <LoaderCircle size={15} className="spinner" />}</div>
    {message.content ? <div className="markdown"><Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
      img: ({ alt }) => <span>{alt}</span>,
      a: ({ href, children }) => {
        const source = message.sources.find(item => href === '#quelle-' + item.number)
        return source ? <button type="button" className="citation" aria-haspopup="dialog"
          aria-label={'Quelle ' + source.number + ': ' + source.title}
          onClick={event => onSource(source, event.currentTarget)}>{children}</button> : <span>{children}</span>
      },
      table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
      pre: ({ children, node }) => {
        const code = node?.children.find(child => child.type === 'element')
        const raw = code?.type === 'element' ? code.children.map(child => child.type === 'text' ? child.value : '').join('') : ''
        return <div className="code-block"><div><span>Code</span><Copy text={raw} title="Code kopieren" /></div><pre>{children}</pre></div>
      },
    }}>{markdown}</Markdown></div> : <p className="answer-loading">Suche nach passenden Quellen …</p>}
    {!!message.sources.length && <div className="sources"><strong>Quellen</strong><div>
      {message.sources.map(source => <button type="button" className="source-card" key={source.number} aria-haspopup="dialog"
        onClick={event => onSource(source, event.currentTarget)}>
        <span className="source-number">{source.number}</span><span className="source-content"><b>{source.title}</b><small>
          {[source.document_date && formattedDate(source.document_date), source.page ? 'Seite ' + source.page : 'Abschnitt ' + source.position,
            source.outdated ? 'Überholt' : source.expired ? 'Abgelaufen' : ''].filter(Boolean).join(' · ')}</small></span><FileText size={14} /></button>)}
    </div></div>}
    {!typing && message.content && <Copy text={message.content} />}
  </article>
}

type StreamEvent = { type: 'sources'; value: Source[] } | { type: 'token'; value: string } |
  { type: 'error'; value: { message: string; saved: boolean } } | { type: 'done' }

export function Chat({ initialId }: { initialId: string | null }) {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [messages, setMessages] = useState<Message[]>([])
  const [config, setConfig] = useState<Configuration>()
  const [loading, setLoading] = useState(true)
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [filters, setFilters] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [preview, setPreview] = useState<{ id: string; page: string | null }>()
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
      api<{ categories: string[] }>('/document-facets', 'GET', undefined, controller.signal),
    ]).then(([settings, existing, facets]) => {
      setConfig(settings); setConversations(existing); setCategories(facets.categories)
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
    setError(''); setQuestion(''); setPreview(undefined); follow.current = true
    active.current = initialId
    const controller = new AbortController()
    setMessages([])
    if (initialId) {
      api<Message[]>('/conversations/' + initialId, 'GET', undefined, controller.signal)
        .then(setMessages, problem => { if (!controller.signal.aborted) setError(explain(problem)) })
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
  async function send(event: FormEvent) {
    event.preventDefault()
    const value = question.trim()
    if (!value || busy || !ready) return
    setBusy(true); setError(''); follow.current = true
    const controller = new AbortController()
    request.current = controller
    let id = active.current
    let saved = false
    try {
      if (!id) {
        const created = await api<Conversation>('/conversations', 'POST', { title: value.slice(0, 65) }, controller.signal)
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
        body: JSON.stringify({ question: value, documents: document ? [document] : [], categories: category ? [category] : [] }),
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
          if (item.type === 'done') complete = true
          if (item.type === 'sources' || item.type === 'token') {
            setMessages(previous => previous.map(message => message.id !== streamId ? message : item.type === 'sources'
              ? { ...message, sources: item.value } : { ...message, content: message.content + item.value }))
          }
        }
      }
      if (!complete) throw new Error('Der Antwortstream wurde unterbrochen.')
    } catch (problem) {
      if (!controller.signal.aborted) setError(explain(problem))
      setMessages(previous => {
        const withoutEmpty = previous.filter(message => message.id !== streamId || !!message.content)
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
  async function deleteConversation() {
    try {
      if (!active.current) return
      await api('/conversations/' + active.current, 'DELETE')
      setConfirm(false)
      navigate('chat')
      await refreshList()
    } catch (problem) { setConfirm(false); setError(explain(problem)) }
  }
  return <div className="card chat-layout" ref={layout}>
    <aside className="chat-history">
      <Button variant="secondary" disabled={busy} onClick={() => navigate('chat')}><Plus size={17} />Neue Unterhaltung</Button>
      <div className="chat-list-label">Unterhaltungen</div>
      <div className="chat-history-items">{conversations.map(item => <button key={item.id} title={item.title}
        className={item.id === initialId ? 'active' : ''} disabled={busy} onClick={() => navigate('chat', { id: item.id })}>
        <MessageSquare size={15} /><span>{item.title}</span></button>)}</div>
      {!conversations.length && <p className="muted">Deine Unterhaltungen erscheinen hier.</p>}
    </aside>
    <section className="chat-content">
      <div className="chat-header"><div><h1>KI-Chat</h1><p>{config?.model || 'Antworten aus deiner Wissensdatenbank'}</p></div>
        <div className="topbar-actions"><Button variant="secondary" disabled={busy} onClick={() => setFilters(!filters)} aria-expanded={filters}>
          <ListFilter size={17} />Filter{category || document ? ' · ' + (Number(!!category) + Number(!!document)) : ''}</Button>
          {initialId && <IconButton label="Unterhaltung löschen" disabled={busy} onClick={() => setConfirm(true)}><Trash2 size={17} /></IconButton>}</div></div>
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
        {loading ? <Loading /> : !messages.length ? <Empty icon={Sparkles} title="Was möchtest du wissen?"
          description="Stelle eine Frage zu deinen importierten Dokumenten und E-Mails." /> :
          <div className="message-list" aria-live="polite">{messages.map(message => <MessageBody key={message.id}
            message={message} typing={busy && message.id === streamId} onSource={(source, trigger) => {
              sourceTrigger.current = trigger
              setPreview({ id: source.document_id, page: source.page ? String(source.page) : null })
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
      <form className="composer" onSubmit={send}>
        <textarea aria-label="Frage eingeben" value={question} onChange={event => setQuestion(event.target.value)}
          placeholder={ready ? 'Frage zu deinem Wissen stellen …' : 'Sprachmodell in den Einstellungen verbinden …'}
          maxLength={8000} disabled={!ready || busy} rows={2}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} />
        {busy ? <Button type="button" aria-label="Antwort stoppen" onClick={() => request.current?.abort()}><Square size={17} /></Button>
          : <Button type="submit" aria-label="Frage senden" disabled={!ready || !question.trim()}><ArrowUp size={19} /></Button>}
      </form>
    </div>
    {preview && <DocumentModal key={preview.id} id={preview.id} page={preview.page}
      onOpenDocument={(id, page) => setPreview({ id, page })}
      onClose={() => {
        setPreview(undefined)
        window.requestAnimationFrame(() => sourceTrigger.current?.focus({ preventScroll: true }))
      }} />}
    <Modal open={confirm} onClose={() => setConfirm(false)} title="Unterhaltung löschen?" description="Die Nachrichten und Quellenverweise werden endgültig gelöscht.">
      <div className="modal-footer"><Button variant="secondary" onClick={() => setConfirm(false)}>Abbrechen</Button>
        <Button variant="danger" onClick={deleteConversation}>Löschen</Button></div>
    </Modal>
  </div>
}
