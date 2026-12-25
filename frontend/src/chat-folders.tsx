import { useState, type FormEvent } from 'react'
import { api, explain, type ChatFolder, type Conversation } from './api'
import { Button, Field, Modal, Notice } from './ui'

export function RenameConversation({ conversation, onClose, onSave }: {
  conversation: Conversation; onClose: () => void; onSave: (conversation: Conversation) => void
}) {
  const [title, setTitle] = useState(conversation.title)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !title.trim()) return
    setBusy(true); setError('')
    try {
      onSave(await api<Conversation>('/conversations/' + conversation.id, 'PATCH', { title: title.trim() }))
    } catch (problem) { setError(explain(problem)) }
    finally { setBusy(false) }
  }

  return <Modal open onClose={() => { if (!busy) onClose() }} title="Unterhaltung umbenennen" description="Der Titel erscheint in der Chatliste.">
    <form className="folder-form" onSubmit={submit}>
      {error && <Notice>{error}</Notice>}
      <Field label="Chat-Titel"><input required maxLength={140} value={title} autoFocus
        onChange={event => setTitle(event.target.value)} /></Field>
      <div className="modal-footer">
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Abbrechen</Button>
        <Button type="submit" busy={busy} disabled={!title.trim() || title.trim() === conversation.title}>Speichern</Button>
      </div>
    </form>
  </Modal>
}

export function FolderEditor({ folder, onClose, onSave, onDelete }: {
  folder?: ChatFolder; onClose: () => void; onSave: (folder: ChatFolder) => void; onDelete: (id: string) => void
}) {
  const [name, setName] = useState(folder?.name ?? '')
  const [remove, setRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      if (folder && remove) {
        await api('/chat-folders/' + folder.id, 'DELETE')
        onDelete(folder.id)
      } else {
        const path = folder ? '/chat-folders/' + folder.id : '/chat-folders'
        onSave(await api<ChatFolder>(path, folder ? 'PATCH' : 'POST', { name: name.trim() }))
      }
    } catch (problem) { setError(explain(problem)) }
    finally { setBusy(false) }
  }

  return <Modal open onClose={() => { if (!busy) onClose() }}
    title={remove ? 'Projekt löschen?' : folder ? 'Projekt bearbeiten' : 'Neues Projekt'}
    description={remove ? 'Die Unterhaltungen bleiben unter „Ohne Projekt“ erhalten.' : 'Gruppiere Unterhaltungen zu einem Thema.'}>
    <form className="folder-form" onSubmit={submit}>
      {error && <Notice>{error}</Notice>}
      {!remove && <Field label="Projektname"><input required maxLength={100} value={name}
        onChange={event => setName(event.target.value)} /></Field>}
      <div className="modal-footer">
        {folder && !remove && <Button type="button" variant="ghost" className="danger-text" disabled={busy}
          onClick={() => { setRemove(true); setError('') }}>Projekt löschen</Button>}
        <Button type="button" variant="secondary" disabled={busy} onClick={remove ? () => { setRemove(false); setError('') } : onClose}>Abbrechen</Button>
        <Button type="submit" variant={remove ? 'danger' : 'primary'} busy={busy} disabled={!remove && !name.trim()}>
          {remove ? 'Projekt löschen' : 'Speichern'}</Button>
      </div>
    </form>
  </Modal>
}

export function MoveConversation({ conversation, folders, onClose, onMove }: {
  conversation: Conversation; folders: ChatFolder[]; onClose: () => void; onMove: (conversation: Conversation) => void
}) {
  const [destination, setDestination] = useState(conversation.folder_id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function move(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      onMove(await api<Conversation>('/conversations/' + conversation.id + '/folder', 'PATCH', {
        folder_id: destination || null,
      }))
    } catch (problem) { setError(explain(problem)) }
    finally { setBusy(false) }
  }

  return <Modal open onClose={() => { if (!busy) onClose() }} title="Unterhaltung verschieben" description={conversation.title}>
    <form className="folder-form" onSubmit={move}>
      {error && <Notice>{error}</Notice>}
      <Field label="Zielprojekt"><select value={destination} onChange={event => setDestination(event.target.value)}>
        <option value="">Ohne Projekt</option>
        {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select></Field>
      <div className="modal-footer">
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Abbrechen</Button>
        <Button type="submit" busy={busy} disabled={destination === (conversation.folder_id ?? '')}>Verschieben</Button>
      </div>
    </form>
  </Modal>
}
