import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import Placeholder from '@tiptap/extension-placeholder'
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
  const isTask = item.isTask
  const [listId, setListId] = useState(item.listId ?? '')
  const [dueDate, setDueDate] = useState(() => splitDue(item.due).date)
  const [dueTime, setDueTime] = useState(() => splitDue(item.due).time)
  const [priority, setPriority] = useState<Priority>(item.priority)
  const [progress, setProgress] = useState(item.progress)
  const [progressFromSubtasks, setProgressFromSubtasks] = useState(item.progressFromSubtasks)
  const [closing, setClosing] = useState(false)
  const [projectMenuOpen, setProjectMenuOpen] = useState(false)
  const [subtaskTitle, setSubtaskTitle] = useState('')
  const [subtasksHeight, setSubtasksHeight] = useState<number | null>(null)
  const [deleteSubtaskUid, setDeleteSubtaskUid] = useState<string | null>(null)
  const [markdownFocused, setMarkdownFocused] = useState(false)
  const [visibleViewport, setVisibleViewport] = useState<{ height: number; top: number } | null>(null)
  const projectPickerRef = useRef<HTMLDivElement>(null)
  const subtasksRef = useRef<HTMLElement>(null)
  const splitterDrag = useRef<{ startY: number; startHeight: number } | null>(null)
  const editorContent = useRef({ uid: item.uid, body: item.body })
  const editorExtensions = useMemo(
    () => [
      StarterKit,
      Markdown,
      Placeholder.configure({ placeholder: 'Write a note. Try # heading, **bold**, or - a list.' }),
    ],
    []
  )
  const editor = useEditor({
    extensions: editorExtensions,
    content: item.body,
    contentType: 'markdown',
    editorProps: { attributes: { 'aria-label': 'Note' } },
    onUpdate: ({ editor: currentEditor }) => {
      const body = currentEditor.getMarkdown()
      editorContent.current = { uid: item.uid, body }
      patch(item.uid, { body })
    },
    onFocus: () => setMarkdownFocused(true),
    onBlur: () => setMarkdownFocused(false),
  })
  const activeFormats = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) => ({
      bold: currentEditor?.isActive('bold') ?? false,
      italic: currentEditor?.isActive('italic') ?? false,
      strike: currentEditor?.isActive('strike') ?? false,
      code: currentEditor?.isActive('code') ?? false,
      heading: currentEditor?.isActive('heading', { level: 2 }) ?? false,
      bulletList: currentEditor?.isActive('bulletList') ?? false,
      orderedList: currentEditor?.isActive('orderedList') ?? false,
      blockquote: currentEditor?.isActive('blockquote') ?? false,
      codeBlock: currentEditor?.isActive('codeBlock') ?? false,
    }),
  })
  const subtasks =
    useLiveQuery(
      () => db.items.where('parentId').equals(item.uid).filter((child) => !child.deletedAt).sortBy('createdAt'),
      [item.uid]
    ) ?? []

  const close = useCallback(() => setClosing(true), [])

  useEffect(() => {
    if (!editor || (editorContent.current.uid === item.uid && editorContent.current.body === item.body)) return
    editor.commands.setContent(item.body, { contentType: 'markdown', emitUpdate: false })
    editorContent.current = { uid: item.uid, body: item.body }
  }, [editor, item.uid, item.body])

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

  const projectName = lists.find((project) => project.uid === listId)?.name ?? 'No project'
  const subtaskToDelete = subtasks.find((subtask) => subtask.uid === deleteSubtaskUid)
  const displayedProgress = progressFromSubtasks
    ? subtasks.length
      ? Math.round((subtasks.filter((subtask) => subtask.doneAt).length / subtasks.length) * 100)
      : 0
    : progress

  return (
    <div
      className={`sheet${closing ? ' closing' : ''}${markdownFocused ? ' markdown-focused' : ''}${projectMenuOpen ? ' project-menu-open' : ''}`}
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
            <label className="progress-auto" title="Calculate progress from subtasks">
              <input
                type="checkbox"
                checked={progressFromSubtasks}
                onChange={(event) => {
                  setProgressFromSubtasks(event.target.checked)
                  patch(item.uid, { progressFromSubtasks: event.target.checked })
                }}
              />
              Auto
            </label>
          </div>
        </div>
      )}
      {isTask && !item.parentId && (
        <section
          className="subtasks"
          aria-label="Subtasks"
          ref={subtasksRef}
          style={{
            height: subtasksHeight ?? undefined,
            maxHeight: subtasksHeight === null ? undefined : 'none',
          }}
        >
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
      {isTask && !item.parentId && (
        <div
          className="editor-splitter"
          role="separator"
          aria-label="Resize subtasks and markdown"
          aria-orientation="horizontal"
          aria-valuemin={80}
          aria-valuemax={Math.max(80, Math.round(window.innerHeight * 0.65))}
          aria-valuenow={Math.round(subtasksHeight ?? 220)}
          tabIndex={0}
          onPointerDown={(event) => {
            splitterDrag.current = {
              startY: event.clientY,
              startHeight: subtasksRef.current?.getBoundingClientRect().height ?? 220,
            }
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={(event) => {
            if (!splitterDrag.current) return
            const { startY, startHeight } = splitterDrag.current
            setSubtasksHeight(Math.max(80, Math.min(window.innerHeight * 0.65, startHeight + event.clientY - startY)))
          }}
          onPointerUp={() => {
            splitterDrag.current = null
          }}
          onPointerCancel={() => {
            splitterDrag.current = null
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
            event.preventDefault()
            const currentHeight = subtasksHeight ?? subtasksRef.current?.getBoundingClientRect().height ?? 220
            const change = event.key === 'ArrowUp' ? 24 : -24
            setSubtasksHeight(Math.max(80, Math.min(window.innerHeight * 0.65, currentHeight + change)))
          }}
        />
      )}
      <section className="markdown-editor" aria-label="Markdown">
        <div className="markdown-toolbar" role="group" aria-label="Text formatting">
          <button
            type="button"
            aria-label="Bold"
            title="Bold"
            aria-pressed={activeFormats?.bold ?? false}
            disabled={!editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor?.chain().focus().toggleBold().run()}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            aria-label="Italic"
            title="Italic"
            aria-pressed={activeFormats?.italic ?? false}
            disabled={!editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
          >
            <em>I</em>
          </button>
          <button
            type="button"
            aria-label="Strikethrough"
            title="Strikethrough"
            aria-pressed={activeFormats?.strike ?? false}
            disabled={!editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor?.chain().focus().toggleStrike().run()}
          >
            <s>S</s>
          </button>
          <button
            type="button"
            aria-label="Inline code"
            title="Inline code"
            aria-pressed={activeFormats?.code ?? false}
            disabled={!editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor?.chain().focus().toggleCode().run()}
          >
            <code>{'</>'}</code>
          </button>
          <button
            type="button"
            aria-label="Heading 2"
            title="Heading 2"
            aria-pressed={activeFormats?.heading ?? false}
            disabled={!editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
          >
            H2
          </button>
          <button
            type="button"
            aria-label="Bulleted list"
            title="Bulleted list"
            aria-pressed={activeFormats?.bulletList ?? false}
            disabled={!editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          >
            •
          </button>
          <button
            type="button"
            aria-label="Numbered list"
            title="Numbered list"
            aria-pressed={activeFormats?.orderedList ?? false}
            disabled={!editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          >
            1.
          </button>
          <button
            type="button"
            aria-label="Quote"
            title="Quote"
            aria-pressed={activeFormats?.blockquote ?? false}
            disabled={!editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          >
            &gt;
          </button>
          <button
            type="button"
            aria-label="Code block"
            title="Code block"
            aria-pressed={activeFormats?.codeBlock ?? false}
            disabled={!editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
          >
            {'{}'}
          </button>
          <button
            type="button"
            aria-label="Insert divider"
            title="Insert divider"
            disabled={!editor}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => editor?.chain().focus().setHorizontalRule().run()}
          >
            —
          </button>
        </div>
        <div className="markdown-workspace">
          <EditorContent editor={editor} />
        </div>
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
