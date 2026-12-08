import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowDownToLine, ArrowRight, CloudUpload, FilePlus2, FileText, ListChecks, Mail, Plus, SlidersHorizontal, X } from 'lucide-react'
import { api, bytes, emptyMetadata, explain, navigate, type Doc, type Metadata } from './api'
import { Button, Empty, FileMark, Heading, IconButton, MetadataFields, Notice, StatusBadge } from './ui'

type Result = { id: string; duplicate: boolean }
const accepted = '.pdf,.eml,.msg,.docx,.xlsx,.csv,.txt,.md,.markdown,.html,.htm,.png,.jpg,.jpeg,.tif,.tiff'

function sendFile(file: File, data: object, progress: (value: number) => void) {
  return new Promise<Result>((resolve, reject) => {
    const form = new FormData()
    form.append('file', file)
    form.append('metadata', JSON.stringify(data))
    const upload = new XMLHttpRequest()
    upload.open('POST', '/api/documents/upload')
    upload.setRequestHeader('X-KH-Request', '1')
    upload.responseType = 'json'
    upload.upload.onprogress = event => {
      if (event.lengthComputable) progress(Math.round(100 * event.loaded / event.total))
    }
    upload.onload = () => {
      if (upload.status >= 200 && upload.status < 300) resolve(upload.response)
      else reject(new Error(typeof upload.response?.detail === 'string' ? upload.response.detail : 'Upload fehlgeschlagen.'))
    }
    upload.onerror = () => reject(new Error('Der Server war während des Uploads nicht erreichbar.'))
    upload.send(form)
  })
}

export function ImportPage({ replaces }: { replaces: string | null }) {
  const [mode, setMode] = useState<'files' | 'text' | 'email'>('files')
  const [files, setFiles] = useState<File[]>([])
  const [content, setContent] = useState('')
  const [metadata, setMetadata] = useState<Metadata>(emptyMetadata)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [transfer, setTransfer] = useState('')
  const [percent, setPercent] = useState(0)
  const [jobIds, setJobIds] = useState<string[]>([])
  const [jobs, setJobs] = useState<Doc[]>([])
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)

  useEffect(() => {
    if (!jobIds.length) return
    const controller = new AbortController()
    async function refresh() {
      try { setJobs(await api<Doc[]>('/document-status', 'POST', jobIds, controller.signal)) }
      catch (problem) { if (!controller.signal.aborted) setError(explain(problem)) }
    }
    void refresh()
    const timer = window.setInterval(refresh, 2000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [jobIds])
  useEffect(() => {
    if (!replaces) return
    let cancelled = false
    api<Doc>('/documents/' + replaces).then(previous => {
      if (!cancelled) setMetadata({ title: previous.title, category: previous.category, tags: previous.tags,
        document_date: null, valid_from: null, valid_to: null })
    }, problem => { if (!cancelled) setError(explain(problem)) })
    return () => { cancelled = true }
  }, [replaces])

  function add(incoming: File[]) {
    setError('')
    const allowed = incoming.filter(file => file.size > 0 && file.size <= 32 * 1024 * 1024
      && accepted.split(',').includes('.' + file.name.split('.').pop()?.toLowerCase()))
    if (allowed.length !== incoming.length) setError('Einige Dateien sind leer, größer als 32 MB oder haben ein nicht unterstütztes Format.')
    setFiles(previous => {
      const unique = [...previous]
      for (const file of allowed) if (!unique.some(item => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) unique.push(file)
      return unique.slice(0, replaces ? 1 : 50)
    })
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(''); setNote('')
    let duplicates = 0
    let queued = 0
    const rejected: File[] = []
    const errors: string[] = []
    const data = { ...metadata, title: files.length > 1 && mode === 'files' ? '' : metadata.title, replaces_id: replaces }
    function register(result: Result) {
      if (result.duplicate) duplicates++
      else queued++
      setJobIds(current => [result.id, ...current.filter(id => id !== result.id)].slice(0, 100))
    }
    try {
      if (mode === 'files') {
        for (const [index, file] of files.entries()) {
          setPercent(0)
          setTransfer(`Datei ${index + 1} von ${files.length} · ${file.name}`)
          try { register(await sendFile(file, data, setPercent)) }
          catch (problem) { rejected.push(file); errors.push(file.name + ' · ' + explain(problem)) }
        }
        setFiles(rejected)
        if (errors.length) setError(errors.join('\n'))
      } else {
        register(await api<Result>('/documents/manual', 'POST', { ...data, kind: mode, content }))
        setContent('')
      }
      setNote([queued ? queued + ' zur Verarbeitung übergeben.' : '', duplicates ? duplicates + ' bereits vorhanden.' : ''].filter(Boolean).join(' '))
    } catch (problem) { setError(explain(problem)) }
    finally { setBusy(false); setTransfer('') }
  }
  return <div className="page-stack">
    <Heading title={replaces ? 'Neue Version importieren' : 'Wissen hinzufügen'}
      description={replaces ? 'Die bisherige Version wird nach erfolgreicher Indexierung als überholt markiert.'
        : 'Importiere Dateien, E-Mails oder Text in deine lokale Wissensdatenbank.'} />
    <div className="import-layout">
      <form className="card section-card" onSubmit={submit}>
        <div className="tabs" aria-label="Importart">
          {([{ id: 'files', icon: ArrowDownToLine, label: 'Dateien' }, { id: 'email', icon: Mail, label: 'E-Mail' },
            { id: 'text', icon: FileText, label: 'Text' }] as const).map(({ id, icon: Icon, label }) =>
            <button type="button" className={mode === id ? 'selected' : ''} key={id} disabled={busy}
              aria-pressed={mode === id} onClick={() => setMode(id)}><Icon size={16} />{label}</button>)}
        </div>
        {mode === 'files' ? <>
          <input ref={picker} type="file" accept={accepted} multiple={!replaces} hidden
            onChange={event => { add(Array.from(event.target.files ?? [])); event.target.value = '' }} />
          <div className={'drop-zone' + (dragging ? ' dragging' : '')}
            onDragEnter={event => { event.preventDefault(); dragDepth.current++; if (!busy) setDragging(true) }}
            onDragLeave={event => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false) }}
            onDragOver={event => event.preventDefault()}
            onDrop={event => { event.preventDefault(); dragDepth.current = 0; setDragging(false); if (!busy) add(Array.from(event.dataTransfer.files)) }}>
            <div className="drop-icon"><CloudUpload size={30} /></div>
            <h2>{replaces ? 'Ziehe die neue Version hierher' : 'Dateien hier ablegen'}</h2>
            <p>Bis zu 32 MB pro Datei{replaces ? '' : ' · mehrere Dateien möglich'}</p>
            <Button type="button" variant="secondary" onClick={() => picker.current?.click()} disabled={busy}>
              <FilePlus2 size={16} />Dateien auswählen</Button>
          </div>
          <div className="format-hints">{['PDF', 'EML', 'MSG', 'DOCX', 'XLSX', 'CSV', 'TXT', 'MD', 'HTML', 'PNG', 'JPG', 'TIFF'].map(format => <span key={format}>{format}</span>)}</div>
          {!!files.length && <div className="file-list">{files.map((file, index) => <div className="file-row" key={file.name + file.lastModified + file.size}>
            <FileMark extension={file.name.split('.').pop() ?? ''} /><span><strong>{file.name}</strong><small>{bytes(file.size)}</small></span>
            <IconButton label="Datei entfernen" disabled={busy} onClick={() => setFiles(current => current.filter((_, n) => n !== index))}><X size={17} /></IconButton>
          </div>)}</div>}
        </> : <label className="field manual-content"><span>{mode === 'email' ? 'Vollständige E-Mail' : 'Textinhalt'}</span>
          <textarea rows={11} value={content} maxLength={4000000} disabled={busy} onChange={event => setContent(event.target.value)}
            placeholder={mode === 'email' ? 'Von: …\nAn: …\nBetreff: …\n\nNachrichtentext' : 'Füge hier den zu importierenden Text ein.'} />
          {mode === 'email' && <small>Füge die Kopfzeilen mit ein. Für Anhänge lade die Originaldatei als EML oder MSG hoch.</small>}
        </label>}
        <div className="section-divider" />
        <div className="section-label"><SlidersHorizontal size={17} /><div><h2>Metadaten</h2>
          <p>Optional. Bei mehreren Dateien wird der Titel aus dem Dateinamen oder Betreff abgeleitet.</p></div></div>
        <MetadataFields value={metadata} onChange={setMetadata} attachment />
        {error && <Notice>{error}</Notice>}{note && <Notice tone="success">{note}</Notice>}
        {transfer && <div className="transfer"><span>{transfer} · {percent} %</span><progress max={100} value={percent} /></div>}
        <div className="form-actions"><Button type="submit" busy={busy} disabled={mode === 'files' ? !files.length : !content.trim()}>
          <Plus size={16} />Import starten</Button></div>
      </form>
      <section className="card section-card import-status">
        <div className="section-label"><ListChecks size={20} /><div><h2>Importfortschritt</h2>
          <p>Extraktion, OCR und Indexierung</p></div></div>
        {jobs.length ? <div className="jobs">{jobs.map(job => <div className="job" key={job.id}>
          <div className="job-head"><strong title={job.title}>{job.title}</strong><StatusBadge status={job.status} /></div>
          <progress aria-label={'Fortschritt ' + job.title} max={100} value={job.progress} />
          <small>{job.error || (job.status === 'ready' ? `${job.chunks} Abschnitte` : job.progress + ' %')}</small>
        </div>)}</div> : <Empty icon={ListChecks} title="Keine Importe in dieser Ansicht" description="Sobald du einen Import startest, erscheint hier sein Fortschritt." />}
        <Button type="button" variant="ghost" onClick={() => navigate('library')}>Zur Wissensdatenbank <ArrowRight size={15} /></Button>
      </section>
    </div>
  </div>
}
