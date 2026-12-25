import '@fontsource-variable/inter'
import '@fontsource-variable/manrope'
import './styles.css'
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDownToLine, ArrowRight, BookOpen, Database, LayoutDashboard, LockKeyhole, LogOut, Menu, MessageSquare, Palette, PanelLeftClose, PanelLeftOpen, Plus, Settings, ShieldCheck } from 'lucide-react'
import { api, explain, navigate, type Page } from './api'
import { Brand, Button, Field, IconButton, Loading, Notice } from './ui'
import { Overview } from './overview'
import { ImportPage } from './import-page'
import { Library } from './library'
import { SettingsPage } from './settings'

const Chat = lazy(() => import('./chat').then(module => ({ default: module.Chat })))

const navigation = [
  { id: 'dashboard', title: 'Dashboard', icon: LayoutDashboard },
  { id: 'import', title: 'Wissen hinzufügen', icon: ArrowDownToLine },
  { id: 'library', title: 'Wissensdatenbank', icon: Database },
  { id: 'chat', title: 'KI-Chat', icon: MessageSquare },
  { id: 'settings', title: 'Einstellungen', icon: Settings },
] as const

type Theme = 'blue' | 'dark' | 'white'

function savedTheme(): Theme {
  const value = localStorage.getItem('kh-color-mode')
  return value === 'white' || value === 'dark' ? value : 'blue'
}

function blueThemeTone() {
  const previous = localStorage.getItem('kh-theme')
  return previous === 'dark' || (previous !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
    ? 'blue-dark' : 'blue'
}

function currentRoute() {
  const [name, query] = location.hash.replace(/^#\/?/, '').split('?')
  return { page: (navigation.some(item => item.id === name) ? name : 'dashboard') as Page, params: new URLSearchParams(query) }
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/login', 'POST', { username, password })
      onLogin()
    } catch (problem) {
      setError(explain(problem))
    } finally {
      setBusy(false)
    }
  }
  return <main className="login-layout">
    <section className="login-art">
      <Brand />
      <div className="login-orbit"><div /><div /><div /><BookOpen size={84} strokeWidth={0.9} /></div>
      <div className="login-art-text"><h1>Unternehmenswissen.<br />An einem Ort.</h1>
        <p>Dokumente, E-Mails und Antworten in einem lokalen Arbeitsbereich.</p></div>
      <div className="login-private"><ShieldCheck size={17} /> Lokale Verarbeitung</div>
    </section>
    <section className="login-content"><form className="login-form" onSubmit={submit}>
      <div className="login-mobile-brand"><Brand /></div>
      <div className="empty-icon"><LockKeyhole size={23} /></div>
      <h2>Willkommen zurück</h2><p>Melde dich bei Knowledge Hub an.</p>
      {error && <Notice>{error}</Notice>}
      <Field label="Benutzername"><input required autoComplete="username" value={username}
        onChange={event => setUsername(event.target.value)} /></Field>
      <Field label="Kennwort"><input required type="password" autoComplete="current-password" value={password}
        onChange={event => setPassword(event.target.value)} /></Field>
      <Button type="submit" busy={busy}>Anmelden <ArrowRight size={17} /></Button>
    </form></section>
  </main>
}

function App() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [route, setRoute] = useState(currentRoute)
  const [mobile, setMobile] = useState(false)
  const [collapsed, setCollapsed] = useState(localStorage.getItem('kh-sidebar') === 'collapsed')
  const [theme, setTheme] = useState(savedTheme)
  const [blueTone] = useState(blueThemeTone)
  const [logoutError, setLogoutError] = useState('')
  useEffect(() => {
    api('/session').then(() => setSignedIn(true), () => setSignedIn(false))
    const hash = () => { setRoute(currentRoute()); setMobile(false) }
    const logout = () => setSignedIn(false)
    window.addEventListener('hashchange', hash)
    window.addEventListener('kh-logout', logout)
    return () => { window.removeEventListener('hashchange', hash); window.removeEventListener('kh-logout', logout) }
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = theme === 'blue' ? blueTone : theme
    localStorage.setItem('kh-color-mode', theme)
  }, [blueTone, theme])
  useEffect(() => { localStorage.setItem('kh-sidebar', collapsed ? 'collapsed' : 'open') }, [collapsed])
  if (signedIn === null) return <div className="fullscreen-loading"><Loading /></div>
  if (!signedIn) return <Login onLogin={() => setSignedIn(true)} />
  const current = navigation.find(item => item.id === route.page)!
  async function logout() {
    try {
      await api('/logout', 'POST')
      setLogoutError('')
      setSignedIn(false)
    } catch (problem) { setLogoutError(explain(problem)) }
  }
  return <div className={collapsed ? 'app-shell collapsed' : 'app-shell'}>
    {mobile && <button className="mobile-backdrop" aria-label="Navigation schließen" onClick={() => setMobile(false)} />}
    <aside className={'sidebar' + (mobile ? ' mobile-open' : '')}>
      <div className="sidebar-brand"><a href="#/dashboard" aria-label="Knowledge Hub Dashboard"><Brand /></a></div>
      <nav aria-label="Hauptnavigation">
        {navigation.map(({ id, title, icon: Icon }) => <a key={id} href={'#/' + id} title={title}
          aria-current={route.page === id ? 'page' : undefined} className={route.page === id ? 'nav-item active' : 'nav-item'}>
          <Icon size={19} /><span>{title}</span></a>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="local-label"><ShieldCheck size={17} /><span>Lokale Verarbeitung</span></div>
        <div className="account"><div className="avatar">A</div><div className="account-name"><strong>Administrator</strong></div>
          <IconButton label="Abmelden" onClick={logout}><LogOut size={17} /></IconButton></div>
      </div>
    </aside>
    <div className="workspace">
      <div className="topbar"><div className="topbar-path">
        <div className="desktop-toggle"><IconButton label={collapsed ? 'Navigation ausklappen' : 'Navigation einklappen'}
          onClick={() => setCollapsed(!collapsed)}>{collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}</IconButton></div>
        <div className="mobile-toggle"><IconButton label="Navigation öffnen" onClick={() => setMobile(!mobile)}><Menu size={21} /></IconButton></div>
        <span className="topbar-divider" /><span className="crumb-home">Knowledge Hub</span><span className="crumb-slash">/</span><strong>{current.title}</strong>
      </div><div className="topbar-actions">
        <label className="theme-picker" title="Farbschema">
          <Palette size={15} aria-hidden="true" />
          <select aria-label="Farbschema" value={theme} onChange={event => setTheme(event.target.value as Theme)}>
            <option value="blue">Blau</option>
            <option value="dark">Dunkel</option>
            <option value="white">Weiß</option>
          </select>
        </label>
        <Button variant="secondary" className="header-import" onClick={() => navigate('import')}>
        <Plus size={16} /><span>Importieren</span></Button></div></div>
      <main className={'main-content ' + (route.page === 'chat' ? 'chat-main' : '')}>
        {logoutError && <Notice>{logoutError}</Notice>}
        {route.page === 'dashboard' && <Overview />}
        {route.page === 'import' && <ImportPage key={route.params.toString()} replaces={route.params.get('replaces')} />}
        {route.page === 'library' && <Library documentId={route.params.get('doc')} sourcePage={route.params.get('page')} />}
        {route.page === 'chat' && <Suspense fallback={<Loading />}><Chat initialId={route.params.get('id')} /></Suspense>}
        {route.page === 'settings' && <SettingsPage />}
      </main>
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
