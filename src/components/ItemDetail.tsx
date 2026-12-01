import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { joinDue, splitDue } from '../utils/due'
import { addSubtask, db, deleteItem, patch, type Item, type List, type Priority } from '../utils/db'
import { DatePicker, PriorityPicker, TimePicker, type TimeFormat } from './ItemFields'
import { ConfirmDelete } from './ConfirmDialogs'

export default function ItemDetail({
  item,
  lists,
  timeFormat,
  onClose,
  onOpenSubtask,
}: {
  item: Item
  lists: List[]
  timeFormat: TimeFormat
  onClose: () => void
  onOpenSubtask: (uid: string) => void
}) {
  const [title, setTitle] = useState(item.title)
  const [body, setBody] = useState(item.body)
  const isTask = item.isTask
  const [listId, setListId] = useState(item.listId ?? '')
  const [dueDate, setDueDate] = useState(() => splitDue(item.due).date)
  const [dueTime, setDueTime] = useState(() => splitDue(item.due).time)
  const [priority, setPriority] = useState<Priority>(item.priority)
  const [progress, setProgress] = useState(item.progress)
  const [progressFromSubtasks, setProgressFromSubtasks] = useState(item.progressFromSubtasks)
  const [preview, setPreview] = useState(false)
  const [closing, setClosing] = useState(false)
  const [projectMenuOpen, setProjectMenuOpen] = useState(false)
  const [subtaskTitle, setSubtaskTitle] = useState('')
  const [deleteSubtaskUid, setDeleteSubtaskUid] = useState<string | null>(null)
  const [markdownFocused, setMarkdownFocused] = useState(false)
  const [visibleViewport, setVisibleViewport] = useState<{ height: number; top: number } | null>(null)
  const projectPickerRef = useRef<HTMLDivElement>(null)
  const subtasks =
    useLiveQuery(
      () => db.items.where('parentId').equals(item.uid).filter((child) => !child.deletedAt).sortBy('createdAt'),
      [item.uid]
    ) ?? []

  const close = useCallback(() => setClosing(true), [])

  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const updateViewport = () => setVisibleViewport({ height: viewport.height, top: viewport.offsetTop })
    updateViewport()
    viewport.addEventListener('resize', updateViewport)
    viewport.addEventListener('scroll', updateViewport)
    return () => {
      viewport.removeEventListener('resize', updateViewport)
      viewport.removeEventListener('scroll', updateViewport)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (projectMenuOpen) setProjectMenuOpen(false)
      else close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close, projectMenuOpen])

  useEffect(() => {
    if (!projectMenuOpen) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!projectPickerRef.current?.contains(event.target as Node)) setProjectMenuOpen(false)
    }
    window.addEventListener('pointerdown', closeOnOutsideClick)
    return () => window.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [projectMenuOpen])

  function saveDue(date: string, time: string) {
    const t = date ? time : ''
    setDueDate(date)
    setDueTime(t)
    patch(item.uid, { due: joinDue(date, t) })
  }

  function savePriority(p: Priority) {
    setPriority(p)
    patch(item.uid, { priority: p })
  }

  async function submitSubtask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await addSubtask(item.uid, listId || null, subtaskTitle)
    setSubtaskTitle('')
  }

  const html = preview ? DOMPurify.sanitize(marked.parse(body, { async: false }) as string) : ''
  const projectName = lists.find((project) => project.uid === listId)?.name ?? 'No project'
  const subtaskToDelete = subtasks.find((subtask) => subtask.uid === deleteSubtaskUid)
  const displayedProgress = progressFromSubtasks
    ? subtasks.length
      ? Math.round((subtasks.filter((subtask) => subtask.doneAt).length / subtasks.length) * 100)
      : 0
    : progress

  return (
    <div
      className={`sheet${closing ? ' closing' : ''}${markdownFocused ? ' markdown-focused' : ''}`}
      role="dialog"
      aria-label="Edit item"
      style={
        visibleViewport
          ? { top: visibleViewport.top, height: visibleViewport.height, bottom: 'auto' }
          : undefined
      }
      onAnimationEnd={(e) => {
        if (closing && e.target === e.currentTarget) onClose()
      }}
    >
      <div className="bar editor-header">
        <button onClick={close}>Back</button>
        <button onClick={close}>Save</button>
      </div>
      <input
        className="sheet-title"
        value={title}
        onChange={(e) => {
          setTitle(e.target.value)
          patch(item.uid, { title: e.target.value })
        }}
        aria-label="Title"
      />
      {isTask && (
        <div className="fields">
          <div className="field due-field">
            <span>Due</span>
            <DatePicker value={dueDate} onChange={(date) => saveDue(date, dueTime)} />
          </div>
          {dueDate && (
            <div className="field time-field">
              <span>Time</span>
              <TimePicker value={dueTime} onChange={(time) => saveDue(dueDate, time)} format={timeFormat} />
            </div>
          )}
          <div className="field priority-field">
            <span>Priority</span>
            <PriorityPicker value={priority} onChange={savePriority} />
          </div>
          <div className="progress-field">
            <label htmlFor="task-progress">Progress</label>
            <input
              id="task-progress"
              type="range"
              min="0"
              max="100"
              step="1"
              value={displayedProgress}
              disabled={progressFromSubtasks}
              aria-valuetext={`${displayedProgress}%`}
              onChange={(event) => {
                const nextProgress = Number(event.target.value)
                setProgress(nextProgress)
                patch(item.uid, { progress: nextProgress })
              }}
            />
            <output htmlFor="task-progress">{displayedProgress}%</output>
          </div>
          <label className="progress-auto">
            <input
              type="checkbox"
              checked={progressFromSubtasks}
              onChange={(event) => {
                setProgressFromSubtasks(event.target.checked)
                patch(item.uid, { progressFromSubtasks: event.target.checked })
              }}
            />
            Calculate from subtasks
          </label>
        </div>
      )}
      {isTask && !item.parentId && (
        <section className="subtasks" aria-label="Subtasks">
          <h2>Subtasks</h2>
          <ul>
            {subtasks.map((subtask) => (
              <li className={`subtask${subtask.doneAt ? ' done' : ''}`} key={subtask.uid}>
                <button
                  type="button"
                  className="subtask-check"
                  aria-label={subtask.doneAt ? 'Mark subtask as not done' : 'Mark subtask as done'}
                  onClick={() => patch(subtask.uid, { doneAt: subtask.doneAt ? null : Date.now() })}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
                    <path d="M8 12.5l2.8 2.8L16.5 9.5" />
                  </svg>
                </button>
                <button type="button" className="subtask-title" onClick={() => onOpenSubtask(subtask.uid)}>
                  {subtask.title}
                </button>
                <button
                  type="button"
                  className="subtask-delete"
                  aria-label={`Delete subtask ${subtask.title}`}
                  onClick={() => setDeleteSubtaskUid(subtask.uid)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <form className="subtask-add" onSubmit={(event) => void submitSubtask(event)}>
            <input
              value={subtaskTitle}
              onChange={(event) => setSubtaskTitle(event.target.value)}
              placeholder="Add a subtask"
              aria-label="Add a subtask"
            />
            <button type="submit" disabled={!subtaskTitle.trim()}>
              Add
            </button>
          </form>
        </section>
      )}
      <section className="markdown-editor" aria-label="Markdown">
        <div className="markdown-toolbar">
          <span>Markdown</span>
          <button onClick={() => setPreview(!preview)}>{preview ? 'Edit' : 'Preview'}</button>
        </div>
        {preview ? (
          <div className="preview" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <textarea
            value={body}
            onChange={(e) => {
              setBody(e.target.value)
              patch(item.uid, { body: e.target.value })
            }}
            placeholder="Write a note. Markdown works."
            aria-label="Note"
            onFocus={() => setMarkdownFocused(true)}
            onBlur={() => setMarkdownFocused(false)}
          />
        )}
      </section>
      <div className="bar">
        <div className="project-picker" ref={projectPickerRef}>
          <button
            type="button"
            className="project-picker-toggle"
            aria-label={`Project: ${projectName}`}
            aria-haspopup="listbox"
            aria-expanded={projectMenuOpen}
            onClick={() => setProjectMenuOpen((open) => !open)}
          >
            <span>{projectName}</span>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="m4 6 4 4 4-4" />
            </svg>
          </button>
          {projectMenuOpen && (
            <div className="project-picker-menu" role="listbox" aria-label="Choose a project">
              <button
                type="button"
                role="option"
                aria-selected={!listId}
                onClick={() => {
                  setListId('')
                  patch(item.uid, { listId: null })
                  setProjectMenuOpen(false)
                }}
              >
                No project
              </button>
              {lists.map((project) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={listId === project.uid}
                  key={project.uid}
                  onClick={() => {
                    setListId(project.uid)
                    patch(item.uid, { listId: project.uid })
                    setProjectMenuOpen(false)
                  }}
                >
                  {project.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {subtaskToDelete && (
        <ConfirmDelete
          item={subtaskToDelete}
          onCancel={() => setDeleteSubtaskUid(null)}
          onConfirm={async () => {
            await deleteItem(subtaskToDelete.uid)
            setDeleteSubtaskUid(null)
          }}
        />
      )}
    </div>
  )
}
