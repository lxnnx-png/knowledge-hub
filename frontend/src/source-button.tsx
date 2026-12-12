import { useEffect, useId, useRef, useState, type PropsWithChildren } from 'react'
import { ExternalLink } from 'lucide-react'
import { originalInBrowser, sourceLocation, type Source } from './api'

export function SourceButton({ source, className, children, onOpen }: PropsWithChildren<{
  source: Source; className: string; onOpen: (source: Source, trigger: HTMLButtonElement) => void
}>) {
  const [anchor, setAnchor] = useState<DOMRect>()
  const id = useId()
  const timer = useRef<number | undefined>(undefined)
  const wrapper = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const hovered = useRef(false)
  const suppressFocus = useRef(false)

  function show(button: HTMLButtonElement) {
    window.clearTimeout(timer.current)
    setAnchor(button.getBoundingClientRect())
  }

  function hideAfterPointerMove() {
    hovered.current = false
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if (!hovered.current && !wrapper.current?.contains(document.activeElement)) setAnchor(undefined)
    }, 240)
  }

  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    if (!anchor) return
    function dismiss(event: Event) {
      if (event.type === 'scroll' && event.target instanceof Element && event.target.closest('.source-popover')) return
      hovered.current = false
      setAnchor(undefined)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (wrapper.current?.contains(document.activeElement) && trigger.current !== document.activeElement) {
        suppressFocus.current = true
        trigger.current?.focus({ preventScroll: true })
        suppressFocus.current = false
      }
      dismiss(event)
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('resize', dismiss)
    window.addEventListener('scroll', dismiss, true)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('scroll', dismiss, true)
    }
  }, [anchor])

  const width = Math.min(390, window.innerWidth - 24)
  const left = anchor ? Math.max(12, Math.min(anchor.left, window.innerWidth - width - 12)) : 12
  const above = anchor && anchor.top > window.innerHeight - anchor.bottom
  const pdf = source.extension === 'pdf'
  return <span className="source-trigger" ref={wrapper} onBlur={event => {
    if (!hovered.current && !event.currentTarget.contains(event.relatedTarget as Node | null)) setAnchor(undefined)
  }}>
    <button ref={trigger} type="button" className={className} aria-haspopup="dialog"
      aria-label={`Quelle ${source.number}: ${source.title}, ${sourceLocation(source)}`}
      aria-describedby={anchor ? id : undefined}
      onPointerEnter={event => {
        if (event.pointerType === 'touch') return
        hovered.current = true
        show(event.currentTarget)
      }}
      onPointerLeave={hideAfterPointerMove}
      onFocus={event => { if (!suppressFocus.current) show(event.currentTarget) }}
      onKeyDown={event => { if (event.key === 'Tab' && !event.shiftKey && !anchor && pdf) show(event.currentTarget) }}
      onClick={event => { setAnchor(undefined); onOpen(source, event.currentTarget) }}>{children}</button>
    {anchor && <span className="source-popover"
      style={{ left, width, maxHeight: Math.max(86, Math.min(280, (above ? anchor.top : window.innerHeight - anchor.bottom) - 16)),
        ...(above ? { bottom: window.innerHeight - anchor.top + 6 } : { top: anchor.bottom + 6 }) }}
      onPointerEnter={() => { hovered.current = true; window.clearTimeout(timer.current) }}
      onPointerLeave={hideAfterPointerMove}>
      <span className="source-popover-header">
        <span><strong>{source.title}</strong><small>Quelle {source.number} · {sourceLocation(source)}</small></span>
        {pdf && <a className="source-pdf-link" href={originalInBrowser(source.document_id, source.page)}
          target="_blank" rel="noopener" aria-label={source.page ? 'Original-PDF auf Seite ' + source.page + ' öffnen' : 'Original-PDF öffnen'}>
          <ExternalLink size={14} />PDF öffnen
        </a>}
      </span>
      <span id={id} className="source-popover-excerpt">{source.text || 'Der zitierte Abschnitt ist nicht mehr verfügbar.'}</span>
    </span>}
  </span>
}
