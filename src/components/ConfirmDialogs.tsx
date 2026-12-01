import { useEffect, useId, useState } from 'react'
import type { Item } from '../utils/db'

export function ConfirmDelete({
  item,
  title,
  description,
  confirmLabel = 'Delete',
  onCancel,
  onConfirm,
}: {
  item?: Item
  title?: string
  description?: string
  confirmLabel?: string
  onCancel: () => void
  onConfirm: () => void | Promise<void>
}) {
  const id = useId()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const dialogTitle = title ?? (item ? `Delete this ${item.isTask ? 'task' : 'note'}?` : 'Delete this item?')
  const dialogDescription = description ?? item?.title ?? ''

  return (
    <div className="confirm-scrim" onClick={onCancel}>
      <div
        className="confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`confirm-title-${id}`}
        aria-describedby={`confirm-text-${id}`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={`confirm-title-${id}`}>{dialogTitle}</h2>
        <p id={`confirm-text-${id}`}>{dialogDescription}</p>
        <div className="confirm-actions">
          <button autoFocus onClick={onCancel}>
            Cancel
          </button>
          <button className="danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function ConfirmDeleteProject({
  projectName,
  archived,
  onCancel,
  onArchive,
  onDelete,
}: {
  projectName: string
  archived: boolean
  onCancel: () => void
  onArchive: (archiveItems: boolean) => void | Promise<void>
  onDelete: (deleteItems: boolean) => void | Promise<void>
}) {
  const [deleteItems, setDeleteItems] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="confirm-scrim" onClick={onCancel}>
      <div
        className="confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="project-confirm-title"
        aria-describedby="project-confirm-text"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="project-confirm-title">{archived ? 'Restore this project?' : 'Archive this project?'}</h2>
        <p id="project-confirm-text">{projectName}</p>
        <label className="confirm-checkbox">
          <input type="checkbox" checked={deleteItems} onChange={(e) => setDeleteItems(e.target.checked)} />
          Also archive/delete all tasks and notes in this project
        </label>
        <div className="confirm-actions">
          <button autoFocus onClick={onCancel}>
            Cancel
          </button>
          <button className="primary" onClick={() => onArchive(deleteItems)}>
            {archived ? 'Restore' : 'Archive'}
          </button>
          <button className="danger" onClick={() => onDelete(deleteItems)}>
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}

export function ConfirmSettingsChanges({
  onCancel,
  onDiscard,
  onSave,
}: {
  onCancel: () => void
  onDiscard: () => void
  onSave: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="confirm-scrim" onClick={onCancel}>
      <div
        className="confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="settings-confirm-title"
        aria-describedby="settings-confirm-text"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="settings-confirm-title">Save settings before leaving?</h2>
        <p id="settings-confirm-text">You have unsaved changes.</p>
        <div className="confirm-actions">
          <button autoFocus onClick={onCancel}>
            Keep editing
          </button>
          <button onClick={onDiscard}>Discard</button>
          <button className="primary" onClick={onSave}>
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
