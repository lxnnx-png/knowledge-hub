import { useEffect, useState } from 'react'
import { Activity, ArrowRight, ArrowUpRight, Boxes, Cpu, Database, FileStack, FileText, HardDrive, Layers3, Mail, MessageSquare, Network, Plus, Server, Sparkles } from 'lucide-react'
import { api, bytes, explain, formattedDate, navigate, number, type Dashboard, type Doc } from './api'
import { Badge, Button, Empty, FileMark, Loading, Notice, StatusBadge, TextLink } from './ui'

const metrics = [
  { label: 'Dokumente', key: 'documents', icon: FileText, style: 'lavender' },
  { label: 'E-Mails', key: 'emails', icon: Mail, style: 'blue' },
  { label: 'Vektoren', key: 'vectors', icon: Boxes, style: 'green' },
  { label: 'Textabschnitte', key: 'chunks', icon: Layers3, style: 'gold' },
] as const

export function Overview() {
  const [stats, setStats] = useState<Dashboard>()
  const [recent, setRecent] = useState<Doc[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    async function refresh() {
      try {
        const [dashboard, docs] = await Promise.all([
          api<Dashboard>('/dashboard', 'GET', undefined, controller.signal),
          api<{ items: Doc[] }>('/documents?limit=4', 'GET', undefined, controller.signal).catch(() => ({ items: [] })),
        ])
        setStats(dashboard)
        setRecent(docs.items)
        setError('')
      } catch (problem) { if (!controller.signal.aborted) setError(explain(problem)) }
    }
    void refresh()
    const timer = window.setInterval(refresh, 12000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [])
  const diskPercent = stats?.disk_total ? Math.round((1 - stats.disk_free / stats.disk_total) * 100) : null
  const services = [
    { icon: Database, name: 'PostgreSQL', description: 'Dokumente und Chatverläufe', status: stats?.postgres ? 'Verfügbar' : 'Nicht erreichbar', tone: stats?.postgres ? 'good' : 'bad' },
    { icon: Layers3, name: 'Qdrant', description: 'Semantische Suche', status: stats?.qdrant ? 'Verfügbar' : 'Nicht erreichbar', tone: stats?.qdrant ? 'good' : 'bad' },
    { icon: Cpu, name: 'Embedding-Modell', description: stats?.embedding_model === 'bge-m3' ? 'BGE-M3 auf DGX Spark' : 'Multilingual E5 Small', status: stats?.embedding ? (stats.embedding_model === 'bge-m3' ? 'Konfiguriert' : 'Installiert') : 'Fehlt', tone: stats?.embedding ? 'good' : 'bad' },
    { icon: Network, name: 'DGX Spark', description: 'Lokales Sprachmodell', status: ({
      unconfigured: 'Nicht konfiguriert', unchecked: 'Ungeprüft', reachable: 'Erreichbar', unreachable: 'Nicht erreichbar',
    } as Record<string, string>)[stats?.dgx ?? 'unchecked'],
      tone: stats?.dgx === 'reachable' ? 'good' : stats?.dgx === 'unreachable' ? 'bad' : 'neutral' },
  ]
  return <div className="overview">
    <section className="hero">
      <div className="hero-lines" aria-hidden="true"><div /><div /><div /><div /><div className="hero-glyph"><Layers3 size={66} strokeWidth={1} /></div></div>
      <div className="hero-content"><div className="hero-tag"><Sparkles size={14} /> Dein lokaler Wissensspeicher</div>
        <h1>Unternehmenswissen<br />auf einen Blick.</h1>
        <p>Dokumente und E-Mails sammeln, durchsuchen und im KI-Chat befragen.</p>
        <div className="hero-actions"><Button className="hero-primary" onClick={() => navigate('import')}><Plus size={18} />Wissen hinzufügen</Button>
          <Button variant="secondary" className="hero-secondary" onClick={() => navigate('chat')}><MessageSquare size={17} />KI-Chat öffnen<ArrowUpRight size={15} /></Button></div></div>
    </section>
    {error && <Notice>{error}</Notice>}
    <section aria-label="Kennzahlen" className="metric-grid">
      {metrics.map(({ label, key, icon: Icon, style }) => <article className="card metric" key={key}>
        <div className={'metric-icon ' + style}><Icon size={19} /></div><div><div className="metric-value">{number(stats?.[key])}</div>
          <div className="metric-label">{label}</div></div></article>)}
    </section>
    <div className="dashboard-grid">
      <section className="card dashboard-card">
        <header className="card-heading"><div className="card-heading-icon"><FileStack size={19} /></div>
          <div><h2>Letzte Importe</h2><p>Zuletzt hinzugefügte Inhalte</p></div>
          <TextLink onClick={() => navigate('library')}>Alle anzeigen</TextLink>
        </header>
        {recent.length ? <div className="recent-list">{recent.map(doc => <button key={doc.id} className="recent-row"
          onClick={() => navigate('library', { doc: doc.id })}>
          <FileMark extension={doc.extension} /><span className="recent-title"><strong>{doc.title}</strong>
            <small>{doc.extension.toUpperCase()} · {formattedDate(doc.imported_at)}</small></span><StatusBadge status={doc.status} />
        </button>)}</div> : stats ? <Empty icon={FileStack} title="Noch keine Inhalte"
          description="Importiere deine erste Datei oder füge Text direkt ein."
          action={<TextLink onClick={() => navigate('import')}>Zum Import</TextLink>} /> : <Loading />}
      </section>
      <section className="card dashboard-card">
        <header className="card-heading"><div className="card-heading-icon"><Activity size={19} /></div>
          <div><h2>Systemstatus</h2><p>Dienste und Verbindungen</p></div>
          <TextLink onClick={() => navigate('settings')}>Einstellungen</TextLink>
        </header>
        {stats ? <div className="service-list">{services.map(({ icon: Icon, name, description, status, tone }) =>
          <div className="service-row" key={name}><Icon size={17} /><div><strong>{name}</strong><small>{description}</small></div>
            <Badge tone={tone}>{status}</Badge></div>)}</div> : <Loading />}
      </section>
    </div>
    <section className="card storage-card">
      <div className="card-heading"><div className="card-heading-icon"><HardDrive size={19} /></div><div><h2>Speicher</h2>
        <p>Dateisystem der persistenten Daten</p></div><div className="storage-value">{diskPercent == null ? '—' : diskPercent + ' % belegt'}</div></div>
      <progress aria-label="Belegter Speicherplatz" max={100} value={diskPercent ?? undefined} />
      <div className="storage-meta"><span><Server size={15} />{bytes(stats?.disk_free)} frei von {bytes(stats?.disk_total)}</span>
        <span>Originale {bytes(stats?.original_bytes)} · Modell {bytes(stats?.model_bytes)}</span></div>
    </section>
    {!!stats?.pending && <button className="notice info overview-queue" onClick={() => navigate('library')}>
      <Activity size={17} />{number(stats.pending)} in Verarbeitung oder in der Warteschlange <ArrowRight size={16} />
    </button>}
  </div>
}
