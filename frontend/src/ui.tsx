import * as Dialog from '@radix-ui/react-dialog'
import clsx from 'clsx'
import { AlertCircle, ArrowRight, BookOpen, Check, CircleHelp, Database, FileText, LoaderCircle, X } from 'lucide-react'
import type { ButtonHTMLAttributes, PropsWithChildren, ReactNode } from 'react'
import { statusLabel, type Metadata, type Status } from './api'

export function Brand({ compact = false }: { compact?: boolean }) {
  return <div className="brand"><div className="brand-symbol"><BookOpen size={19} strokeWidth={2.2} /></div>
    {!compact && <div><strong>Knowledge Hub</strong><small>Lokaler Arbeitsbereich</small></div>}</div>
}

export function Button({ className, variant = 'primary', busy, disabled, children, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; busy?: boolean }) {
  return <button className={clsx('button', 'button-' + variant, className)} disabled={disabled || busy} {...props}>
    {busy && <LoaderCircle className="spinner" size={16} />}{children}
  </button>
}

export function IconButton({ label, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className="icon-button" title={label} aria-label={label} {...props}>{children}</button>
}

export function Notice({ children, tone = 'error' }: PropsWithChildren<{ tone?: 'error' | 'info' | 'success' }>) {
  const Icon = tone === 'error' ? AlertCircle : tone === 'success' ? Check : CircleHelp
  return <div className={'notice ' + tone} role={tone === 'error' ? 'alert' : 'status'}><Icon size={17} /><div>{children}</div></div>
}

export function Heading({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{actions}</header>
}

export function Field({ label, hint, children }: PropsWithChildren<{ label: string; hint?: string }>) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

export function MetadataFields({ value, onChange, attachment = false }: {
  value: Metadata; onChange: (value: Metadata) => void; attachment?: boolean
}) {
  return <div className="form-grid">
    <Field label="Titel"><input value={value.title} maxLength={220} placeholder={attachment ? 'Dateiname oder Betreff' : 'Titel eingeben'}
      onChange={event => onChange({ ...value, title: event.target.value })} /></Field>
    <Field label="Kategorie"><input value={value.category} maxLength={100} placeholder="z. B. Personal"
      onChange={event => onChange({ ...value, category: event.target.value })} /></Field>
    <Field label="Tags" hint="Mit Kommas trennen"><input value={value.tags.join(',')} maxLength={2000}
      placeholder="Richtlinie, Onboarding" onChange={event => onChange({ ...value, tags: event.target.value.split(',') })} /></Field>
    <Field label="Dokumentendatum"><input type="date" value={value.document_date ?? ''}
      onChange={event => onChange({ ...value, document_date: event.target.value || null })} /></Field>
    <Field label="Gültig ab"><input type="date" value={value.valid_from ?? ''}
      onChange={event => onChange({ ...value, valid_from: event.target.value || null })} /></Field>
    <Field label="Gültig bis"><input type="date" value={value.valid_to ?? ''}
      onChange={event => onChange({ ...value, valid_to: event.target.value || null })} /></Field>
  </div>
}

export function Badge({ children, tone = 'neutral' }: PropsWithChildren<{ tone?: string }>) {
  return <span className={'badge ' + tone}><i />{children}</span>
}

export function StatusBadge({ status }: { status: Status }) {
  return <Badge tone={status === 'ready' ? 'good' : status === 'failed' ? 'bad' : status === 'processing' ? 'accent' : 'neutral'}>
    {statusLabel[status]}
  </Badge>
}

export function Empty({ title, description, action, icon: Icon = Database }: {
  title: string; description: string; action?: ReactNode; icon?: typeof Database
}) {
  return <div className="empty"><div className="empty-icon"><Icon size={23} /></div><h3>{title}</h3>
    <p>{description}</p>{action}</div>
}

export function Loading({ label = 'Wird geladen …' }: { label?: string }) {
  return <div className="loading" role="status"><LoaderCircle className="spinner" size={19} />{label}</div>
}

export function Modal({ open, onClose, title, description, children, className }: PropsWithChildren<{
  open: boolean; onClose: () => void; title: string; description: string; className?: string
}>) {
  return <Dialog.Root open={open} onOpenChange={value => { if (!value) onClose() }}>
    <Dialog.Portal><Dialog.Overlay className="modal-overlay" /><Dialog.Content className={clsx('modal', className)}>
      <div className="modal-top"><div><Dialog.Title>{title}</Dialog.Title>
        <Dialog.Description>{description}</Dialog.Description></div>
        <Dialog.Close asChild><IconButton label="Schließen"><X size={20} /></IconButton></Dialog.Close></div>
      {children}
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>
}

export function FileMark({ extension }: { extension: string }) {
  return <div className={'file-mark ' + (['pdf', 'eml', 'msg', 'xlsx', 'csv'].includes(extension) ? extension : '')}>
    <FileText size={17} /></div>
}

export function TextLink({ children, onClick }: PropsWithChildren<{ onClick: () => void }>) {
  return <button className="text-link" onClick={onClick}>{children}<ArrowRight size={14} /></button>
}
