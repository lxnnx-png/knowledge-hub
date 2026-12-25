import { useId, useState, type DragEvent } from 'react'
import { ChevronRight, Folder, FolderOpen, FolderPlus, Inbox, ListChecks, MessageSquare, Pencil, Plus, Trash2 } from 'lucide-react'
import { type ChatFolder, type Conversation } from './api'
import { Button, IconButton } from './ui'

const dragType = 'application/x-knowledge-hub-conversation'
export const unfiled = 'unfiled'

export function ChatHistory({ folders, conversations, currentId, collapsed, disabled, onToggle, onOpen, onNew,
  onCreateFolder, onEditFolder, onMove, selection, onSelect, onToggleSelection, onDeleteSelection }: {
  folders: ChatFolder[]; conversations: Conversation[]; currentId: string | null; collapsed: Set<string>; disabled: boolean
  onToggle: (id: string) => void; onOpen: (id: string) => void; onNew: (folderId?: string) => void
  onCreateFolder: () => void; onEditFolder: (folder: ChatFolder) => void
  onMove: (conversationId: string, folderId: string | null) => void
  selection: Set<string> | undefined; onSelect: (ids: string[]) => void
  onToggleSelection: () => void; onDeleteSelection: () => void
}) {
  const treeId = useId()
  const [dragged, setDragged] = useState<Conversation>()
  const [dropTarget, setDropTarget] = useState<string>()
  const grouped = new Map<string, Conversation[]>()
  for (const chat of conversations) {
    const key = chat.folder_id ?? unfiled
    const group = grouped.get(key)
    if (group) group.push(chat)
    else grouped.set(key, [chat])
  }

  function dragOver(event: DragEvent, key: string) {
    if (disabled || selection || !dragged || (dragged.folder_id ?? unfiled) === key || !event.dataTransfer.types.includes(dragType)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setDropTarget(key)
  }

  function endDrag() {
    setDragged(undefined)
    setDropTarget(undefined)
  }

  function drop(event: DragEvent, key: string, folderId: string | null) {
    if (!disabled && !selection && dragged && (dragged.folder_id ?? unfiled) !== key && event.dataTransfer.getData(dragType) === dragged.id) {
      event.preventDefault()
      onMove(dragged.id, folderId)
    }
    endDrag()
  }

  function group(folder?: ChatFolder) {
    const key = folder?.id ?? unfiled
    const name = folder?.name ?? 'Ohne Projekt'
    const chats = grouped.get(key) ?? []
    const open = !collapsed.has(key)
    const rowsId = treeId + '-' + key
    const FolderIcon = folder ? (open ? FolderOpen : Folder) : Inbox
    return <section className="chat-project" key={key} data-chat-folder={key}>
      <div className={'chat-project-row' + (dropTarget === key ? ' drop-target' : '')}
        onDragOver={event => dragOver(event, key)}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(target => target === key ? undefined : target)
        }}
        onDrop={event => drop(event, key, folder?.id ?? null)}>
        <button type="button" className="chat-project-toggle" title={name} aria-expanded={open} aria-controls={rowsId}
          onClick={() => onToggle(key)}>
          <ChevronRight className="chat-project-chevron" size={14} /><FolderIcon size={17} />
          <span>{name}</span><small aria-hidden="true">{chats.length}</small>
        </button>
        {folder && !selection && <div className="chat-project-actions">
          <IconButton label={`Neuer Chat in ${name}`} disabled={disabled} onClick={() => onNew(folder.id)}><Plus size={15} /></IconButton>
          <IconButton label={`${name} bearbeiten`} disabled={disabled} onClick={() => onEditFolder(folder)}><Pencil size={14} /></IconButton>
        </div>}
      </div>
      <ul className="chat-project-chats" id={rowsId} hidden={!open}>
        {chats.map(chat => <li key={chat.id}>{selection ? <label className="chat-history-item chat-selection-item" title={chat.title}>
          <input type="checkbox" checked={selection.has(chat.id)} disabled={disabled}
            onChange={() => onSelect(selection.has(chat.id) ? [...selection].filter(id => id !== chat.id) : [...selection, chat.id])} />
          <span>{chat.title}</span>
        </label> :
          <button type="button" className={'chat-history-item' + (chat.id === dragged?.id ? ' dragging' : '')}
            draggable={!disabled} disabled={disabled} title={chat.title} aria-current={chat.id === currentId ? 'page' : undefined}
            onClick={() => onOpen(chat.id)} onDragStart={event => {
              event.dataTransfer.setData(dragType, chat.id)
              event.dataTransfer.effectAllowed = 'move'
              setDragged(chat)
            }} onDragEnd={endDrag}>
            <MessageSquare size={15} /><span>{chat.title}</span>
          </button>}
        </li>)}
      </ul>
    </section>
  }

  return <>
    <div className="chat-history-toolbar">
      {selection ? <>
        <Button variant="secondary" disabled={disabled} onClick={onToggleSelection}>Abbrechen</Button>
        <IconButton label="Ausgewählte Chats löschen" disabled={disabled || !selection.size}
          onClick={onDeleteSelection}><Trash2 size={17} /></IconButton>
      </> : <>
        <Button variant="secondary" disabled={disabled} onClick={() => onNew()}><Plus size={17} />Neuer Chat</Button>
        <IconButton label="Chats auswählen" disabled={disabled || !conversations.length}
          onClick={onToggleSelection}><ListChecks size={18} /></IconButton>
      </>}
    </div>
    {selection && <div className="chat-selection-summary">
      <label><input type="checkbox" checked={!!conversations.length && selection.size === conversations.length}
        disabled={disabled || !conversations.length}
        onChange={event => onSelect(event.target.checked ? conversations.map(chat => chat.id) : [])} /> Alle Chats</label>
      <span aria-live="polite">{selection.size} ausgewählt</span>
    </div>}
    <div className="chat-project-heading"><h2>Projekte</h2>
      {!selection && <IconButton label="Neues Projekt" disabled={disabled} onClick={onCreateFolder}><FolderPlus size={18} /></IconButton>}
    </div>
    <nav className="chat-project-list" aria-label="Projekte und Unterhaltungen">
      {folders.map(folder => group(folder))}
      {group()}
    </nav>
  </>
}
