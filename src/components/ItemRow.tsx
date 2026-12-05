import { useRef } from 'react'
import { daysUntilDue, formatDue } from '../utils/due'
import type { Item, Priority } from '../utils/db'
import PriorityMark from './PriorityMark'

const LONG_PRESS_MS = 500

type ItemRowProps = {
  item: Item
  now: number
  progress: number
  leaving: boolean
  canReorder: boolean
  dragging: boolean
  onReorderStart: (uid: string) => void
  onReorderMove: (uid: string, clientX: number, clientY: number) => void
  onReorderEnd: () => void
  onReorderCancel: () => void
  onReorderByKeyboard: (uid: string, offset: -1 | 1) => void
  onToggle: () => void
  onArchive: () => void
  onOpen: () => void
  onAskDelete: () => void
}

export default function ItemRow({
  item,
  now,
  progress,
  leaving,
  canReorder,
  dragging,
  onReorderStart,
  onReorderMove,
  onReorderEnd,
  onReorderCancel,
  onReorderByKeyboard,
  onToggle,
  onArchive,
  onOpen,
  onAskDelete,
}: ItemRowProps) {
  const timer = useRef<number | undefined>(undefined)
  const origin = useRef<{ x: number; y: number } | null>(null)
  const held = useRef(false)

  function cancel() {
    window.clearTimeout(timer.current)
    origin.current = null
  }

  function hold() {
    cancel()
    held.current = true
    navigator.vibrate?.(15)
    onAskDelete()
  }

  const due = item.isTask ? item.due : null
  const daysLeft = due ? daysUntilDue(due, now) : null
  const dueUrgency = !item.doneAt && daysLeft !== null ? (daysLeft <= 0 ? 'urgent' : daysLeft === 1 ? 'soon' : '') : ''
  const late = dueUrgency === 'urgent' && daysLeft !== null && daysLeft < 0
  const priority: Priority = item.isTask ? item.priority : 0

  return (
    <li
      data-item-uid={item.uid}
      className={`slot${item.isTask && item.doneAt ? ' done' : ''}${!item.isTask && item.doneAt ? ' archived' : ''}${leaving ? ' leaving' : ''}${dragging ? ' dragging' : ''}`}
    >
      <div
        className="row"
        onPointerDown={(e) => {
          held.current = false
          if (e.button !== 0) return
          origin.current = { x: e.clientX, y: e.clientY }
          timer.current = window.setTimeout(hold, LONG_PRESS_MS)
        }}
        onPointerMove={(e) => {
          const o = origin.current
          if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) cancel()
        }}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        onContextMenu={(e) => {
          e.preventDefault()
          if (!held.current) hold()
        }}
        onClickCapture={(e) => {
          if (held.current) {
            held.current = false
            e.preventDefault()
            e.stopPropagation()
          }
        }}
        onKeyDown={(e) => {
          held.current = false
          if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault()
            onAskDelete()
          }
        }}
      >
        {item.isTask && (
          <button
            type="button"
            className="drag-handle"
            disabled={!canReorder}
            aria-label={`Reorder ${item.title}`}
            aria-keyshortcuts="ArrowUp ArrowDown"
            title="Drag to reorder; use arrow keys when focused"
            onPointerDown={(event) => {
              if (event.button !== 0) return
              event.stopPropagation()
              event.currentTarget.setPointerCapture(event.pointerId)
              onReorderStart(item.uid)
            }}
            onPointerMove={(event) => {
              event.stopPropagation()
              if (event.buttons !== 0) onReorderMove(item.uid, event.clientX, event.clientY)
            }}
            onPointerUp={(event) => {
              event.stopPropagation()
              onReorderEnd()
            }}
            onPointerCancel={(event) => {
              event.stopPropagation()
              onReorderCancel()
            }}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
            }}
            onContextMenu={(event) => {
              event.preventDefault()
              event.stopPropagation()
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault()
                event.stopPropagation()
                onReorderByKeyboard(item.uid, event.key === 'ArrowUp' ? -1 : 1)
              }
            }}
          >
            <svg viewBox="0 0 16 24" aria-hidden="true">
              <circle cx="5" cy="6" r="1.5" />
              <circle cx="11" cy="6" r="1.5" />
              <circle cx="5" cy="12" r="1.5" />
              <circle cx="11" cy="12" r="1.5" />
              <circle cx="5" cy="18" r="1.5" />
              <circle cx="11" cy="18" r="1.5" />
            </svg>
          </button>
        )}
        {item.isTask && (
          <button className="box" aria-label={item.doneAt ? 'Mark as not done' : 'Mark as done'} onClick={onToggle}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
              <path d="M8 12.5l2.8 2.8L16.5 9.5" />
            </svg>
          </button>
        )}
        <button className="title" onClick={onOpen}>
          {item.body.trim() && (
            <span className="description-indicator" aria-label="Has description" title="Has description">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3 2.5h6l4 4v7a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5z" />
                <path d="M9 2.5v4h4M5.5 9h5M5.5 11.5h5" />
              </svg>
            </span>
          )}
          <span className="text">{item.title}</span>
          {(due || priority > 0 || progress > 0) && (
            <span className="meta">
              {due && (
                <span className={`due${dueUrgency ? ` ${dueUrgency}` : ''}`}>
                  {late && <span className="sr-only">Overdue: </span>}
                  {formatDue(due, now)}
                </span>
              )}
              {priority > 0 && <PriorityMark level={priority} />}
              {progress > 0 && (
                <span className="progress-mark" role="img" aria-label={`${progress}% complete`} title={`${progress}% complete`}>
                  <span style={{ width: `${progress}%` }} />
                </span>
              )}
            </span>
          )}
        </button>
        {!item.isTask && (
          <button
            className="archive-toggle"
            aria-label={item.doneAt ? 'Restore note from archive' : 'Archive note'}
            title={item.doneAt ? 'Restore note' : 'Archive note'}
            onClick={onArchive}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {item.doneAt ? (
                <path d="M4 7h16M6 7v12h12V7M9 11l3-3 3 3M12 8v7" />
              ) : (
                <path d="M4 7h16M6 7v12h12V7M9 11h6M10 15h4M8 4h8" />
              )}
            </svg>
          </button>
        )}
      </div>
    </li>
  )
}
