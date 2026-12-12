import { useEffect, useState } from 'react'
import { ArrowDownToLine, ArrowLeft, ArrowRight, ChevronRight, Database, ExternalLink, FileText, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { api, explain, formattedDate, navigate, number, originalInBrowser, sourceLocation, statusLabel, type Detail, type Doc, type Metadata, type Source } from './api'
import { Badge, Button, Empty, FileMark, Heading, Loading, MetadataFields, Modal, Notice, StatusBadge } from './ui'

type Facets = { categories: string[]; extensions: string[] }
const pageSize = 25

export function Library({ documentId, sourcePage }: { documentId: string | null; sourcePage: string | null }) {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [extension, setExtension] = useState('')
  const [status, setStatus] = useState('')
  const [age, setAge] = useState('')
  const [facets, setFacets] = useState<Facets>({ categories: [], extensions: [] })
  const [page, setPage] = useState(0)
  const [result, setResult] = useState<{ items: Doc[]; total: number }>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(query); setPage(0) }, 270)
    return () => window.clearTimeout(timer)
  }, [query])
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ q: search, category, extension, status, age,
      offset: String(page * pageSize), limit: String(pageSize) })
    async function refresh() {
      try {
        const [found, filters] = await Promise.all([
          api<{ items: Doc[]; total: number }>('/documents?' + params, 'GET', undefined, controller.signal),
          api<Facets>('/document-facets', 'GET', undefined, controller.signal),
        ])
        setResult(found); setFacets(filters); setError('')
        if (page > 0 && page * pageSize >= found.total) setPage(Math.max(0, Math.ceil(found.total / pageSize) - 1))
      } catch (problem) { if (!controller.signal.aborted) setError(explain(problem)) }
    }
    void refresh()
    const timer = window.setInterval(refresh, 5000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [search, category, extension, status, age, page, revision])

  const selectable = result?.items.filter(doc => doc.status !== 'processing' && (doc.status !== 'deleting' || doc.error)) ?? []
  const visibleSelected = selectable.filter(doc => selected.has(doc.id)).length
  const pageSelected = selectable.length > 0 && visibleSelected === selectable.length

  function filter(set: (value: string) => void, value: string) {
    set(value)
    setPage(0)
    setSelected(new Set())
  }

  function select(ids: string[], checked: boolean) {
    setSelected(current => {
      const updated = new Set(current)
      for (const id of ids) {
        if (checked) updated.add(id)
        else updated.delete(id)
      }
      return updated
    })
  }

  async function deleteSelection() {
    setDeleting(true)
    setDeleteError('')
    setNotice('')
    try {
      const { count } = await api<{ count: number }>('/documents/bulk-delete', 'POST', { ids: [...selected] })
      setSelected(new Set())
      setConfirmDelete(false)
      setNotice(count === 0 ? 'Die ausgewählten Dokumente wurden bereits entfernt.' :
        count === 1 ? 'Ein Dokument wurde zum Löschen vorgemerkt.' : `${number(count)} Einträge wurden zum Löschen vorgemerkt.`)
      setRevision(value => value + 1)
    } catch (problem) {
      setDeleteError(explain(problem))
    } finally {
      setDeleting(false)
    }
  }

  return <div className="page-stack">
    <Heading title="Wissensdatenbank" description="Durchsuche und verwalte deine Dokumente, E-Mails und Versionen."
      actions={<Button onClick={() => navigate('import')}><Plus size={17} />Wissen hinzufügen</Button>} />
    {error && <Notice>{error}</Notice>}
    {notice && <Notice tone="success">{notice}</Notice>}
    <section className="card library-card">
      <div className="library-toolbar">
        <label className="search-field"><Search size={17} /><input type="search" aria-label="Inhalte suchen" value={query}
          onChange={event => { setQuery(event.target.value); setSelected(new Set()) }} placeholder="Titel, Tags oder Text suchen …" /></label>
        <select aria-label="Kategorie filtern" value={category} onChange={event => filter(setCategory, event.target.value)}>
          <option value="">Alle Kategorien</option>{facets.categories.map(value => <option key={value}>{value}</option>)}</select>
        <select aria-label="Format filtern" value={extension} onChange={event => filter(setExtension, event.target.value)}>
          <option value="">Alle Formate</option>{facets.extensions.map(value => <option key={value} value={value}>{value.toUpperCase()}</option>)}</select>
        <select aria-label="Status filtern" value={status} onChange={event => filter(setStatus, event.target.value)}>
          <option value="">Alle Status</option>{Object.entries(statusLabel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <select aria-label="Version filtern" value={age} onChange={event => filter(setAge, event.target.value)}>
          <option value="">Alle Versionen</option><option value="current">Aktuell</option><option value="outdated">Überholt</option></select>
      </div>
      {selected.size > 0 && <div className="library-toolbar library-selection">
        <span aria-live="polite">{number(selected.size)} ausgewählt</span>
        <Button type="button" variant="danger" onClick={() => { setDeleteError(''); setConfirmDelete(true) }}>
          <Trash2 size={16} />Auswahl löschen
        </Button>
        <Button type="button" variant="ghost" onClick={() => setSelected(new Set())}>Auswahl aufheben</Button>
      </div>}
      {!result ? <Loading /> : result.items.length ? <div className="table-scroll"><table className="document-table">
        <thead><tr><th scope="col" className="document-select">
          <input type="checkbox" aria-label="Alle verfügbaren Dokumente auf dieser Seite auswählen"
            checked={pageSelected} disabled={!selectable.length}
            ref={input => { if (input) input.indeterminate = visibleSelected > 0 && !pageSelected }}
            onChange={event => select(selectable.map(doc => doc.id), event.target.checked)} />
        </th><th>Titel</th><th>Typ</th><th>Quelle</th><th>Dokumentdatum</th><th>Importiert</th><th>Chunks</th><th>Status</th><th><span className="sr-only">Öffnen</span></th></tr></thead>
        <tbody>{result.items.map(doc => <tr key={doc.id}>
          <td className="document-select"><input type="checkbox" aria-label={doc.title + ' auswählen'}
            checked={selected.has(doc.id)} disabled={!selected.has(doc.id) && !selectable.includes(doc)}
            onChange={event => select([doc.id], event.target.checked)} /></td>
          <td><button className="document-name" onClick={() => navigate('library', { doc: doc.id })}><FileMark extension={doc.extension} />
            <span><strong>{doc.title}</strong><small>{doc.category || doc.filename}{doc.version > 1 ? ' · V' + doc.version : ''}</small></span></button></td>
          <td><span className="file-type">{doc.extension.toUpperCase()}</span></td><td>{doc.source}</td>
          <td>{formattedDate(doc.document_date)}</td><td>{formattedDate(doc.imported_at)}</td><td>{number(doc.chunks)}</td>
          <td><div className="table-status"><StatusBadge status={doc.status} />{doc.outdated && <Badge>Überholt</Badge>}</div></td>
          <td><button className="icon-button" aria-label={doc.title + ' öffnen'} onClick={() => navigate('library', { doc: doc.id })}><ChevronRight size={17} /></button></td>
        </tr>)}</tbody>
      </table></div> : <Empty icon={Database} title={search || category || extension || status || age ? 'Keine passenden Inhalte' : 'Deine Wissensdatenbank ist leer'}
        description={search || category || extension || status || age ? 'Ändere die Suche oder die Filter.' : 'Importierte Dokumente und E-Mails erscheinen hier.'}
        action={!(search || category || extension || status || age) && <Button onClick={() => navigate('import')}><Plus size={16} />Ersten Inhalt hinzufügen</Button>} />}
      {result && <div className="table-footer"><span>{number(result.total)} {result.total === 1 ? 'Eintrag' : 'Einträge'}</span>
        <div><Button variant="ghost" aria-label="Vorherige Seite" disabled={page === 0} onClick={() => setPage(page - 1)}><ArrowLeft size={16} /></Button>
          <Button variant="ghost" aria-label="Nächste Seite" disabled={(page + 1) * pageSize >= result.total} onClick={() => setPage(page + 1)}><ArrowRight size={16} /></Button></div></div>}
    </section>
    {confirmDelete && <Modal open onClose={() => { if (!deleting) setConfirmDelete(false) }}
      title={selected.size === 1 ? 'Ein Dokument endgültig löschen?' : `${number(selected.size)} Dokumente endgültig löschen?`}
      description="Originaldateien, zugehörige Anhänge und Sucheinträge werden ebenfalls gelöscht.">
      {deleteError && <Notice>{deleteError}</Notice>}
      <div className="modal-footer">
        <Button variant="secondary" disabled={deleting} onClick={() => setConfirmDelete(false)}>Abbrechen</Button>
        <Button variant="danger" busy={deleting} onClick={deleteSelection}>Endgültig löschen</Button>
      </div>
    </Modal>}
    {documentId && <DocumentModal key={documentId + ':' + sourcePage} id={documentId} page={sourcePage}
      onClose={() => navigate('library')} onOpenDocument={(id, page) => navigate('library', { doc: id, ...(page ? { page } : {}) })}
      onChange={() => setRevision(value => value + 1)} />}
  </div>
}

export function DocumentModal({ id, page, source, onClose, onOpenDocument, onChange }: {
  id: string; page: string | null; source?: Source; onClose: () => void
  onOpenDocument: (id: string, page: string | null) => void; onChange?: () => void
}) {
  const [doc, setDoc] = useState<Detail>()
  const [draft, setDraft] = useState<(Metadata & { outdated: boolean })>()
  const [tab, setTab] = useState<'text' | 'details'>('text')
  const [text, setText] = useState('')
  const [next, setNext] = useState<number | null>(null)
  const [pages, setPages] = useState<number[]>([])
  const [loadingText, setLoadingText] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [revision, setRevision] = useState(0)
  const path = '/documents/' + id
  const filter = page && /^\d+$/.test(page) ? '&page=' + page : ''
  const original = '/api' + path + '/original'
  const pdfPage = doc?.extension === 'pdf' && filter ? page : null
  const citation = source && (!filter || String(source.page) === page) ? source : undefined
  useEffect(() => {
    const ctrl = new AbortController()
    api<Detail>(path, 'GET', undefined, ctrl.signal).then(result => { setDoc(result); setDraft(result) },
      problem => { if (!ctrl.signal.aborted) setError(explain(problem)) })
    return () => ctrl.abort()
  }, [path, revision])
  useEffect(() => {
    const ctrl = new AbortController()
    setText(''); setNext(null); setLoadingText(true)
    api<{ text: string; next: number | null; pages: number[] }>(path + '/text?offset=0' + filter, 'GET', undefined, ctrl.signal)
      .then(result => { setText(result.text); setNext(result.next); setPages(result.pages) }, problem => {
        if (!ctrl.signal.aborted) setError(explain(problem))
      }).finally(() => { if (!ctrl.signal.aborted) setLoadingText(false) })
    return () => ctrl.abort()
  }, [path, filter, revision])
  async function action(method: string, suffix = '', data?: object) {
    setBusy(true); setError('')
    try {
      await api(path + suffix, method, data)
      onChange?.()
      if (method === 'DELETE') onClose()
      else setRevision(value => value + 1)
    } catch (problem) { setError(explain(problem)) }
    finally { setBusy(false) }
  }
  async function more() {
    setLoadingText(true)
    try {
      const result = await api<{ text: string; next: number | null }>(path + '/text?offset=' + next + filter)
      setText(current => current + result.text); setNext(result.next)
    } catch (problem) { setError(explain(problem)) }
    finally { setLoadingText(false) }
  }
  const editable = doc && ['ready', 'failed'].includes(doc.status)
  return <Modal open onClose={onClose} title={doc?.title ?? 'Dokument'} description={doc ?
    [doc.extension.toUpperCase(), doc.source, 'Version ' + doc.version, formattedDate(doc.document_date)].join(' · ')
    : 'Vorschau und Metadaten'}>
    {error && <Notice>{error}</Notice>}{!doc && !error && <Loading />}
    {doc && <>
      <div className="detail-actions"><StatusBadge status={doc.status} />{doc.outdated && <Badge>Überholt</Badge>}
        {doc.browser_original && <a className="button button-secondary" href={originalInBrowser(id, pdfPage)}
          target="_blank" rel="noopener"><ExternalLink size={16} />{pdfPage ? 'Original auf Seite ' + page + ' öffnen' : 'Original im Browser öffnen'}</a>}
        <a className="button button-secondary" href={original}><ArrowDownToLine size={16} />Original herunterladen</a></div>
      {doc.error && <Notice>{doc.error}</Notice>}
      <div className="tabs detail-tabs">
        <button className={tab === 'text' ? 'selected' : ''} onClick={() => setTab('text')}><FileText size={16} />Textvorschau</button>
        <button className={tab === 'details' ? 'selected' : ''} onClick={() => setTab('details')}>Metadaten</button>
      </div>
      <div className="modal-body">
        {tab === 'text' && <>
          {citation?.text && <figure className="source-quote">
            <figcaption>{citation.title} · {sourceLocation(citation)}</figcaption><blockquote>{citation.text}</blockquote>
          </figure>}
          {!!pages.length && <label className="source-page-label"><span>Text auf Seite</span>
            <select value={filter ? page ?? '' : ''} onChange={event => onOpenDocument(id, event.target.value || null)}>
              <option value="">Ganzes Dokument</option>
              {filter && !pages.includes(Number(page)) && <option value={page ?? ''}>{page}</option>}
              {pages.map(number => <option key={number} value={number}>{number}</option>)}
            </select></label>}
          {!doc.browser_original && <p className="muted">Dieses Dateiformat kannst du hier als extrahierten Text lesen.</p>}
          {text ? <pre className="extracted-text">{text}</pre> : loadingText ? <Loading /> : <p className="muted">Für diese Vorschau ist noch kein Text verfügbar.</p>}
          {next != null && <Button variant="secondary" busy={loadingText} onClick={more}>Mehr Text laden</Button>}
        </>}
        {tab === 'details' && draft && <div className="page-stack">
          {(doc.email.subject || doc.email.sender) && <dl className="email-meta">
            {([['Betreff', doc.email.subject], ['Von', doc.email.sender], ['An', doc.email.to], ['Cc', doc.email.cc],
              ['Gesendet', doc.email.date ? formattedDate(doc.email.date) : undefined],
              ['Anhänge', doc.email.attachments?.join(', ')]]).filter(([, value]) => value).map(([label, value]) =>
              <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>}
          {doc.email.attachment_notes?.map(note => <Notice key={note} tone="info">{note}</Notice>)}
          {!!doc.attachments.length && <div className="detail-actions">{doc.attachments.map(item =>
            <Button variant="secondary" key={item.id} onClick={() => onOpenDocument(item.id, null)}>{item.title}</Button>)}</div>}
          <fieldset disabled={!onChange || !editable || busy}><MetadataFields value={draft} onChange={value => setDraft({ ...value, outdated: draft.outdated })} />
            <label className="checkbox"><input type="checkbox" checked={draft.outdated}
              onChange={event => setDraft({ ...draft, outdated: event.target.checked })} />Als überholt markieren</label>
          </fieldset>
          {onChange && <Button disabled={!editable} busy={busy} onClick={() => action('PATCH', '', draft)}>Änderungen speichern</Button>}
        </div>}
      </div>
      {onChange && <div className="modal-footer">
        <Button variant="secondary" disabled={!editable || busy} onClick={() => action('POST', '/reindex')}><RefreshCw size={15} />Neu indexieren</Button>
        {!doc.parent_id && doc.status === 'ready' && !doc.outdated && <Button variant="secondary" disabled={busy}
          onClick={() => navigate('import', { replaces: id })}><Plus size={15} />Neue Version</Button>}
        <Button variant="ghost" className="danger-text" disabled={doc.status === 'processing' || busy} onClick={() => setConfirm(true)}>
          <Trash2 size={15} />{doc.status === 'deleting' ? 'Löschung erneut anstoßen' : 'Löschen'}</Button>
      </div>}
      {confirm && <div className="confirm-box"><p>Dokument, Originaldatei, Anhänge und Suchvektoren endgültig löschen?</p>
        <Button variant="secondary" onClick={() => setConfirm(false)}>Abbrechen</Button>
        <Button variant="danger" busy={busy} onClick={() => action('DELETE')}>Endgültig löschen</Button></div>}
    </>}
  </Modal>
}
