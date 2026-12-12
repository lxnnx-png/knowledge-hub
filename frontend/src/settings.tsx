import { useEffect, useState, type FormEvent } from 'react'
import { Cpu, FileScan, Network, Save, Search, Settings2, ShieldCheck, SlidersHorizontal, Workflow } from 'lucide-react'
import { api, explain, type Configuration } from './api'
import { Badge, Button, Field, Heading, Loading, Notice } from './ui'

const connectionLabels: Record<string, string> = {
  unchecked: 'Ungeprüft', reachable: 'Erreichbar', unreachable: 'Nicht erreichbar',
}

const releaseDate = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
})

export function SettingsPage() {
  const [config, setConfig] = useState<Configuration>()
  const [saved, setSaved] = useState<Configuration>()
  const [key, setKey] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const [models, setModels] = useState<string[]>([])
  const [busy, setBusy] = useState<'save' | 'models' | 'test' | 'embedding' | 'reindex' | ''>('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api<Configuration>('/settings', 'GET', undefined, controller.signal).then(result => { setConfig(result); setSaved(result) },
      problem => { if (!controller.signal.aborted) setError(explain(problem)) })
    return () => controller.abort()
  }, [])
  if (!config) return <div className="page-stack"><Heading title="Einstellungen" description="Konfiguriere Modellverbindungen, Suche und OCR." />
    {error ? <Notice>{error}</Notice> : <Loading />}</div>

  const update = <K extends keyof Configuration,>(field: K, value: Configuration[K]) =>
    setConfig(current => current ? { ...current, [field]: value } : current)
  const publicApi = config.provider === 'openai_public'
  const targetChanged = !!saved && (['address', 'provider', 'port'] as const).some(field => config[field] !== saved[field])
  const hasKey = config.has_api_key && !(targetChanged && (publicApi || saved?.provider === 'openai_public'))
  const connectionChanged = targetChanged || !!key || clearKey
  const { version, updated_at } = config.release

  async function save(values: Configuration) {
    const stored = await api<Configuration>('/settings', 'PUT', { ...values, api_key: hasKey && clearKey ? '' : key.trim() || null })
    setSaved(stored); setConfig(stored); setKey(''); setClearKey(false)
    return stored
  }
  async function discover() {
    const found = await api<{ models: string[] }>('/settings/models', 'POST')
    setModels(found.models)
    const current = await api<Configuration>('/settings')
    setSaved(current)
    setConfig(current.model || found.models.length !== 1 ? current : { ...current, model: found.models[0] })
    return found.models.length
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!config) return
    setBusy('save'); setError(''); setNotice('')
    try {
      const current = await save(config)
      setNotice('Einstellungen gespeichert.')
      if (current.address && connectionChanged && (current.provider !== 'openai_public' || current.has_api_key)) {
        setModels([])
        try {
          const count = await discover()
          setNotice(count === 1 && !current.model ? 'Ein Modell wurde gefunden. Speichere die Modellauswahl.' :
            `Einstellungen gespeichert. ${count} verfügbare Modelle gefunden.`)
        } catch (problem) {
          update('dgx_status', 'unreachable')
          setError(explain(problem) + ' Die Einstellungen wurden gespeichert.')
        }
      }
    } catch (problem) { setError(explain(problem)) }
    finally { setBusy('') }
  }
  async function check(kind: 'models' | 'test') {
    if (!config) return
    setBusy(kind); setNotice(''); setError('')
    try {
      await save(config)
      if (kind === 'models') {
        const count = await discover()
        setNotice(`${count} verfügbare Modelle gefunden. Speichere die gewünschte Modellauswahl.`)
      } else {
        const result = await api<{ message: string }>('/settings/test', 'POST')
        update('dgx_status', 'reachable')
        setNotice(result.message)
      }
    } catch (problem) {
      update('dgx_status', 'unreachable')
      setError(explain(problem))
    } finally { setBusy('') }
  }

  async function embeddingAction(kind: 'embedding' | 'reindex') {
    if (!config) return
    if (kind === 'reindex' && !window.confirm('Alle Dokumente mit den aktuell gespeicherten Einstellungen neu indexieren? Dokumente in der Warteschlange erscheinen vorübergehend nicht in der Suche.')) return
    setBusy(kind); setNotice(''); setError('')
    try {
      if (kind === 'embedding') {
        const result = await api<{ message: string }>('/settings/embedding/test', 'POST', {
          address: config.embedding_address,
        })
        setNotice(result.message)
      } else {
        const result = await api<{ count: number }>('/documents/reindex-all', 'POST')
        setNotice(`${result.count} Dokumente zur Neuindexierung vorgemerkt.`)
      }
    } catch (problem) { setError(explain(problem)) }
    finally { setBusy('') }
  }

  return <form className="page-stack settings-page" onSubmit={submit}>
    <Heading title="Einstellungen" description="Konfiguriere das Chatmodell, die Suche und die Texterkennung."
      actions={<Button type="submit" busy={busy === 'save'} disabled={!!busy && busy !== 'save'}><Save size={16} />Speichern</Button>} />
    {error && <Notice>{error}</Notice>}{notice && <Notice tone="success">{notice}</Notice>}
    <fieldset disabled={!!busy} className="settings-grid">
      <section className="card section-card settings-wide">
        <header className="section-label"><Network size={20} /><div><h2>Chatmodell</h2><p>Lokaler Modellserver oder öffentlicher API-Anbieter</p></div>
          <Badge tone={config.dgx_status === 'reachable' ? 'good' : config.dgx_status === 'unreachable' ? 'bad' : 'neutral'}>
            {saved?.address ? connectionLabels[config.dgx_status] ?? 'Ungeprüft' : 'Nicht konfiguriert'}</Badge>
        </header>
        <div className="form-grid">
          <Field label="API-Provider"><select value={config.provider} onChange={event => {
            const provider = event.target.value as Configuration['provider']
            if (publicApi || provider === 'openai_public') {
              setConfig({ ...config, provider, address: '', port: null, model: '' })
              setModels([]); setKey(''); setClearKey(false)
            } else {
              update('provider', provider)
            }
          }}>
            <option value="openai">OpenAI-kompatibel (lokal)</option>
            <option value="openai_public">OpenAI-kompatibel (öffentlich)</option><option value="ollama">Ollama</option></select></Field>
          <Field label="API-Adresse" hint={publicApi ? "HTTPS-Basisadresse inklusive des vom Anbieter vorgegebenen API-Pfads." : "Private IP oder lokaler Hostname, optional mit Protokoll und Pfad."}>
            <input value={config.address} maxLength={350} placeholder={publicApi ? "https://api.deepseek.com" : "http://192.168.1.50"} onChange={event => update('address', event.target.value)} /></Field>
          <Field label="API-Port" hint="Optional, wenn der Port bereits in der API-Adresse steht.">
            <input type="number" min={1} max={65535} value={config.port ?? ''} placeholder={publicApi ? '443' : config.provider === 'ollama' ? '11434' : '8000'}
              onChange={event => update('port', event.target.value ? Number(event.target.value) : null)} /></Field>
          <Field label="Modellname"><input value={config.model} maxLength={200} list="available-models" placeholder="Modellname eingeben oder auswählen"
            onChange={event => update('model', event.target.value)} /><datalist id="available-models">{models.map(model => <option key={model} value={model} />)}</datalist></Field>
          {models.length > 0 && <Field label="Verfügbare Modelle"><select value={models.includes(config.model) ? config.model : ''} onChange={event => update('model', event.target.value)}>
            <option value="">Modell auswählen</option>{models.map(model => <option key={model}>{model}</option>)}</select></Field>}
          <Field label="API-Key" hint={hasKey ? 'Ein Schlüssel ist für diese Verbindung hinterlegt.' : publicApi ? 'Erforderlich. Verwende den Schlüssel dieses Anbieters.' : 'Optional, wenn der lokale Dienst einen Schlüssel verlangt.'}>
            <input type="password" maxLength={2000} autoComplete="new-password" value={key} disabled={hasKey && clearKey}
              placeholder={hasKey ? 'Neuen Schlüssel eingeben' : 'API-Key eingeben'} onChange={event => setKey(event.target.value)} /></Field>
        </div>
        {publicApi && <p className="muted">Chatfragen, der jüngste Gesprächsverlauf und passende Dokumentauszüge gehen an den eingestellten Anbieter.</p>}
        {hasKey && <label className="checkbox"><input type="checkbox" checked={clearKey} onChange={event => setClearKey(event.target.checked)} />Gespeicherten Schlüssel entfernen</label>}
        <div className="detail-actions"><Button type="button" variant="secondary" disabled={!config.address} busy={busy === 'models'} onClick={() => check('models')}>
          <Search size={16} />Modelle abrufen</Button>
          <Button type="button" variant="secondary" disabled={!config.address} busy={busy === 'test'} onClick={() => check('test')}>
            <Workflow size={16} />Verbindung testen</Button></div>
      </section>
      <section className="card section-card">
        <header className="section-label"><Cpu size={20} /><div><h2>Embeddings und Suche</h2><p>Indexierung und Auswahl der Textabschnitte</p></div></header>
        <Field label="Embedding-Modell"><select value={config.embedding_model} onChange={event => update('embedding_model', event.target.value)}>
          <option value="intfloat/multilingual-e5-small">E5 Small (lokale CPU)</option>
          <option value="bge-m3">BGE-M3 (DGX Spark über Ollama)</option>
        </select></Field>
        {(config.embedding_model === 'bge-m3' || config.embedding_address) && <>
          <Field label="Ollama-Adresse für Embeddings" hint="Private Adresse einschließlich Port, z. B. http://192.168.1.50:11434">
            <input required={config.embedding_model === 'bge-m3'} value={config.embedding_address} maxLength={350}
              onChange={event => update('embedding_address', event.target.value)} />
          </Field>
          <Button type="button" variant="secondary" disabled={!config.embedding_address.trim()} busy={busy === 'embedding'}
            onClick={() => embeddingAction('embedding')}>Embeddings testen</Button>
        </>}
        <div className="form-grid">
          <Field label="Chunk-Größe (Tokens)"><input required type="number" min={100} max={500} value={config.chunk_size}
            onChange={event => update('chunk_size', Number(event.target.value))} /></Field>
          <Field label="Überlappung (Tokens)"><input required type="number" min={0} max={250} value={config.overlap}
            onChange={event => update('overlap', Number(event.target.value))} /></Field>
          <Field label="Anzahl Suchergebnisse"><input required type="number" min={1} max={15} value={config.results}
            onChange={event => update('results', Number(event.target.value))} /></Field>
        </div>
        <Field label={`Aktualität ${config.recency} % · Relevanz ${100 - config.recency} %`}>
          <input type="range" min={0} max={100} value={config.recency} onChange={event => update('recency', Number(event.target.value))} /></Field>
        <div className="form-grid">
          <Field label="Suchmethode"><select value={config.search_mode}
            onChange={event => update('search_mode', event.target.value as Configuration['search_mode'])}>
            <option value="hybrid">Hybride Suche mit Rangfusion (Standard)</option>
            <option value="legacy">Bisherige Suche</option>
            <option value="fulltext">Volltextsuche</option>
            <option value="vector">Vektorsuche</option>
          </select></Field>
          <Field label="Vektorsuche in" hint="Diese Auswahl ändert vorhandene Vektoren nicht.">
            <select value={config.search_embedding} disabled={config.search_mode === 'fulltext'}
              onChange={event => update('search_embedding', event.target.value as Configuration['search_embedding'])}>
              <option value="all">Allen vorhandenen Modellindizes</option>
              <option value="e5">E5 Small</option>
              <option value="bge">BGE-M3</option>
            </select></Field>
        </div>
        <label className="checkbox"><input type="checkbox" checked={config.reranking}
          onChange={event => update('reranking', event.target.checked)} />Reranking mit multilingualem MiniLM aktivieren</label>
        {config.reranking && !config.reranker_installed && <Notice tone="info">Das Reranking-Modell fehlt. Die Suche verwendet bis zur Installation ihre ursprüngliche Reihenfolge.</Notice>}
        <label className="checkbox"><input type="checkbox" checked={config.neighbor_chunks}
          onChange={event => update('neighbor_chunks', event.target.checked)} />Benachbarte Textabschnitte als Kontext mitliefern</label>
        <p className="muted">Das Embedding-Modell und die Chunk-Größe gelten für neue Importe und Neuindexierungen. Änderungen am Suchmodus und Reranking greifen beim nächsten Chat.</p>
        <Button type="button" variant="secondary" busy={busy === 'reindex'} disabled={!!saved && (
          config.embedding_model !== saved.embedding_model || config.embedding_address !== saved.embedding_address ||
          config.chunk_size !== saved.chunk_size || config.overlap !== saved.overlap ||
          config.ocr_enabled !== saved.ocr_enabled || config.ocr_languages !== saved.ocr_languages || config.ocr_dpi !== saved.ocr_dpi)}
          onClick={() => embeddingAction('reindex')}>Alle Dokumente neu indexieren</Button>
      </section>
      <section className="card section-card">
        <header className="section-label"><FileScan size={20} /><div><h2>Texterkennung</h2><p>Tesseract für Scans und Bilder</p></div></header>
        <label className="checkbox"><input type="checkbox" checked={config.ocr_enabled}
          onChange={event => update('ocr_enabled', event.target.checked)} />OCR bei Bedarf anwenden</label>
        <Field label="Sprachpakete"><select value={config.ocr_languages} onChange={event => update('ocr_languages', event.target.value)}>
          <option value="deu+eng">Deutsch und Englisch</option><option value="deu">Deutsch</option><option value="eng">Englisch</option></select></Field>
        <Field label="PDF-Auflösung (DPI)"><input required type="number" min={100} max={350} value={config.ocr_dpi}
          onChange={event => update('ocr_dpi', Number(event.target.value))} /></Field>
      </section>
      <section className="card section-card settings-wide">
        <header className="section-label"><SlidersHorizontal size={20} /><div><h2>System-Prompt</h2><p>Vorgaben für Antworten und Quellenangaben</p></div></header>
        <textarea required rows={7} aria-label="System-Prompt" maxLength={12000} value={config.system_prompt}
          onChange={event => update('system_prompt', event.target.value)} />
        <p className="muted">Importierte Inhalte werden immer als Quelldaten an das Modell übergeben.</p>
      </section>
    </fieldset>
    <div className="settings-footer"><span><ShieldCheck size={16} /> Alle Einstellungen bleiben lokal.</span>
      <Button type="submit" busy={busy === 'save'} disabled={!!busy && busy !== 'save'}><Settings2 size={16} />Einstellungen speichern</Button></div>
    <p className="settings-version">
      Version {version} · <time dateTime={updated_at}>{releaseDate.format(new Date(updated_at))}</time>
    </p>
  </form>
}
