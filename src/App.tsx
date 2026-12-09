import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Capacitor, type PermissionState, type PluginListenerHandle } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import {
  db,
  addItem,
  addList,
  archiveList,
  deleteItem,
  removeList,
  patch,
  saveTaskOrder,
  compareItemsByDueAndPriority,
  compareItemsByManualOrder,
  DEFAULT_IS_TASK,
  type Item,
  type List,
  type Priority,
} from './utils/db'
import Dropdown from './components/Dropdown'
import ItemDetail from './components/ItemDetail'
import { DatePicker, PriorityPicker, TimePicker, type TimeFormat } from './components/ItemFields'
import ItemRow from './components/ItemRow'
import { ConfirmDelete, ConfirmDeleteProject, ConfirmSettingsChanges } from './components/ConfirmDialogs'
import Logo from './components/Logo'
import { joinDue } from './utils/due'
import {
  getTaskReminders,
  parseQuickRescheduleInterval,
  quickRescheduleLabel,
  rescheduleDueFromToday,
  type QuickRescheduleInterval,
} from './utils/reminders'
import {
  createOnDeviceSpeechRecognition,
  installOnDeviceSpeechModel,
  type LocalSpeechRecognition,
} from './utils/speechRecognition'
import { AndroidSpeechRecognition } from './utils/androidSpeechRecognition'
import { extractTaskDueFromText } from './utils/taskDueFromText'
import { useFirebaseSync } from './utils/useFirebaseSync'
import FirebaseSettings from './components/FirebaseSettings'
import FirebaseConflictPrompt from './components/FirebaseConflictPrompt'
import FirebaseSyncIndicator from './components/FirebaseSyncIndicator'
import './styles.css'

type Undo = { uid: string; kind: 'done' | 'deleted'; relatedUids?: string[] } | null
type ViewTab = 'open' | 'done' | 'archived'

const THEME_KEY = 'pocket-theme'
const ACCENT_KEY = 'pocket-accent'
const TIME_FORMAT_KEY = 'pocket-time-format'
const QUICK_RESCHEDULE_KEY = 'pocket-quick-reschedule'
const REMINDERS_ENABLED_KEY = 'pocket-reminders-enabled'
const VOICE_INPUT_ENABLED_KEY = 'pocket-voice-input-enabled'
const APP_VERSION = import.meta.env.VITE_APP_VERSION || 'dev'
const REMINDER_ACTION_TYPE = 'pocket-task-reminder'
const WEB_REMINDER_HORIZON_MS = 20 * 24 * 60 * 60 * 1000

const ACCENT_OPTIONS = [
  { id: 'amber', name: 'Amber', light: '#e5a228', dark: '#f0b43c' },
  { id: 'blue', name: 'Blue', light: '#2878c7', dark: '#75b7ff' },
  { id: 'green', name: 'Green', light: '#23845b', dark: '#62d39a' },
  { id: 'rose', name: 'Rose', light: '#cc4266', dark: '#ff8da8' },
  { id: 'violet', name: 'Violet', light: '#7454c8', dark: '#b09aff' },
  { id: 'teal', name: 'Teal', light: '#087f8c', dark: '#5bd0d5' },
  { id: 'orange', name: 'Orange', light: '#d65b2a', dark: '#ff9a64' },
  { id: 'slate', name: 'Slate', light: '#526478', dark: '#a8bbce' },
] as const

type AccentId = (typeof ACCENT_OPTIONS)[number]['id']

function readSavedAccent(): AccentId {
  const saved = window.localStorage.getItem(ACCENT_KEY)
  return ACCENT_OPTIONS.find((option) => option.id === saved)?.id ?? 'amber'
}

function readSavedTimeFormat(): TimeFormat {
  const saved = window.localStorage.getItem(TIME_FORMAT_KEY)
  if (saved === '12h' || saved === '24h') return saved
  const hourCycle = new Intl.DateTimeFormat(navigator.language, { hour: 'numeric' }).resolvedOptions().hourCycle
  return hourCycle === 'h11' || hourCycle === 'h12' ? '12h' : '24h'
}

export default function App() {
  const items = useLiveQuery(() => db.items.filter((i) => !i.deletedAt).sortBy('createdAt'), [])
  const lists = useLiveQuery(() => db.lists.filter((l) => !l.deletedAt).sortBy('createdAt'), []) ?? []
  const firebase = useFirebaseSync()
  const [view, setView] = useState('all') // 'all' | 'tasks' | 'notes' | project uid
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [pendingView, setPendingView] = useState<string | null>(null)
  const [viewTab, setViewTab] = useState<ViewTab>('open')
  const [navOpen, setNavOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [savedDarkMode, setSavedDarkMode] = useState(() => {
    const savedTheme = window.localStorage.getItem(THEME_KEY)
    return savedTheme === 'dark' || (savedTheme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  })
  const [savedAccent, setSavedAccent] = useState<AccentId>(readSavedAccent)
  const [darkMode, setDarkMode] = useState(savedDarkMode)
  const [accent, setAccent] = useState<AccentId>(savedAccent)
  const [savedTimeFormat, setSavedTimeFormat] = useState<TimeFormat>(readSavedTimeFormat)
  const [timeFormat, setTimeFormat] = useState<TimeFormat>(savedTimeFormat)
  const [savedQuickReschedule, setSavedQuickReschedule] = useState<QuickRescheduleInterval>(() =>
    parseQuickRescheduleInterval(window.localStorage.getItem(QUICK_RESCHEDULE_KEY))
  )
  const [quickReschedule, setQuickReschedule] = useState(savedQuickReschedule)
  const [remindersEnabled, setRemindersEnabled] = useState(
    () => window.localStorage.getItem(REMINDERS_ENABLED_KEY) === 'true'
  )
  const [notificationPermission, setNotificationPermission] = useState<PermissionState | 'unavailable'>('prompt')
  const [reminderMessage, setReminderMessage] = useState('')
  const [reminderClock, setReminderClock] = useState(() => Date.now())
  const [voiceInputEnabled, setVoiceInputEnabled] = useState(
    () => window.localStorage.getItem(VOICE_INPUT_ENABLED_KEY) === 'true'
  )
  const [voiceInputSetup, setVoiceInputSetup] = useState(false)
  const [voiceMessage, setVoiceMessage] = useState('')
  const [voiceRecording, setVoiceRecording] = useState(false)
  const [fading, setFading] = useState<Set<string>>(new Set())
  const [undo, setUndo] = useState<Undo>(null)
  const [openUid, setOpenUid] = useState<string | null>(null)
  const [confirmUid, setConfirmUid] = useState<string | null>(null)
  const [autoOrderConfirmationOpen, setAutoOrderConfirmationOpen] = useState(false)
  const [draggedTaskIds, setDraggedTaskIds] = useState<string[] | null>(null)
  const [draggedTaskUid, setDraggedTaskUid] = useState<string | null>(null)
  const [deleteProjectUid, setDeleteProjectUid] = useState<string | null>(null)
  const [pendingProjectDelete, setPendingProjectDelete] = useState<{
    uid: string
    name: string
    deleteItems: boolean
  } | null>(null)
  const [archivedProjectsOpen, setArchivedProjectsOpen] = useState(false)
  const [asTask, setAsTask] = useState(DEFAULT_IS_TASK)
  const [modeMenuOpen, setModeMenuOpen] = useState(false)
  const [captureDetailsOpen, setCaptureDetailsOpen] = useState(false)
  const [captureBody, setCaptureBody] = useState('')
  const [captureDueDate, setCaptureDueDate] = useState('')
  const [captureDueTime, setCaptureDueTime] = useState('')
  const [capturePriority, setCapturePriority] = useState<Priority>(0)
  const [dateConfirmationPending, setDateConfirmationPending] = useState(false)
  const [captureNotice, setCaptureNotice] = useState('')
  const [text, setText] = useState('')
  const [newList, setNewList] = useState('')
  const [now, setNow] = useState(() => Date.now()) // for "Today" and overdue, refreshed every minute
  const undoTimer = useRef<number | undefined>(undefined)
  const modePickerRef = useRef<HTMLDivElement>(null)
  const captureDetailsRef = useRef<HTMLDivElement>(null)
  const projectHoldTimer = useRef<number | undefined>(undefined)
  const projectHoldOrigin = useRef<{ x: number; y: number } | null>(null)
  const heldProjectUid = useRef<string | null>(null)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const draggedTaskIdsRef = useRef<string[] | null>(null)
  const initialDraggedTaskIdsRef = useRef<string[] | null>(null)
  const reminderSync = useRef<Promise<void>>(Promise.resolve())
  const speechRecognition = useRef<LocalSpeechRecognition | null>(null)
  const speechSetupId = useRef(0)
  const speechStopRequested = useRef(false)
  const androidSpeechStarting = useRef(false)
  const androidSpeechListeners = useRef<PluginListenerHandle[]>([])

  useEffect(() => {
    if (!modeMenuOpen) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!modePickerRef.current?.contains(event.target as Node)) setModeMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setModeMenuOpen(false)
    }
    window.addEventListener('pointerdown', closeOnOutsideClick)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('pointerdown', closeOnOutsideClick)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [modeMenuOpen])

  useEffect(() => {
    if (!captureDetailsOpen) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!captureDetailsRef.current?.contains(event.target as Node)) setCaptureDetailsOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCaptureDetailsOpen(false)
    }
    window.addEventListener('pointerdown', closeOnOutsideClick)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('pointerdown', closeOnOutsideClick)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [captureDetailsOpen])

  // Cold start check: time until the list is ready
  useEffect(() => {
    if (items) console.info(`list ready after ${Math.round(performance.now())} ms`)
  }, [!!items])

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(t)
  }, [])

  useEffect(() => {
    const theme = darkMode ? 'dark' : 'light'
    const selectedAccent = ACCENT_OPTIONS.find((option) => option.id === accent) ?? ACCENT_OPTIONS[0]
    const root = document.documentElement
    root.dataset.theme = theme
    root.style.setProperty('--thread-light', selectedAccent.light)
    root.style.setProperty('--thread-dark', selectedAccent.dark)
  }, [darkMode, accent])

  useEffect(() => {
    let active = true
    void LocalNotifications.checkPermissions()
      .then(({ display }) => {
        if (active) setNotificationPermission(display)
      })
      .catch((error: unknown) => {
        console.error('Unable to check notification permission', error)
        if (active) setNotificationPermission('unavailable')
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!remindersEnabled) return
    const refresh = () => setReminderClock(Date.now())
    const interval = Capacitor.isNativePlatform() ? undefined : window.setInterval(refresh, 12 * 60 * 60 * 1000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      if (interval !== undefined) window.clearInterval(interval)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [remindersEnabled])

  useEffect(() => {
    let active = true
    let listener: PluginListenerHandle | undefined
    void LocalNotifications.addListener('localNotificationActionPerformed', async ({ actionId, notification }) => {
      try {
        const extra: unknown = notification.extra
        if (!extra || typeof extra !== 'object' || !('itemUid' in extra) || typeof extra.itemUid !== 'string') return
        const item = await db.items.get(extra.itemUid)
        if (!item || item.deletedAt) return

        if (actionId === 'tap') {
          setOpenUid(item.uid)
          setSettingsOpen(false)
          setNavOpen(false)
          await LocalNotifications.removeDeliveredNotificationsById({ ids: [notification.id] })
          return
        }

        if (!item.isTask) return
        if (actionId === 'mark-done') {
          if (!item.doneAt) await patch(item.uid, { doneAt: Date.now() })
        } else if (actionId === 'reschedule') {
          if (!item.doneAt && item.due) {
            const interval = parseQuickRescheduleInterval(window.localStorage.getItem(QUICK_RESCHEDULE_KEY))
            const due = rescheduleDueFromToday(item.due, interval)
            if (due) await patch(item.uid, { due })
          }
        } else {
          return
        }
        await LocalNotifications.removeDeliveredNotificationsById({ ids: [notification.id] })
      } catch (error) {
        console.error('Unable to handle task reminder action', error)
      }
    })
      .then((handle) => {
        if (!active) {
          void handle.remove()
          return
        }
        listener = handle
      })
      .catch((error: unknown) => console.error('Unable to listen for task reminder actions', error))
    return () => {
      active = false
      if (listener) void listener.remove()
    }
  }, [])

  useEffect(() => {
    if (!items) return
    const currentItems = items
    reminderSync.current = reminderSync.current
      .then(async () => {
        await LocalNotifications.cancelAll()
        if (!remindersEnabled) return

        const { display } = await LocalNotifications.checkPermissions()
        setNotificationPermission(display)
        if (display !== 'granted') {
          setReminderMessage('Allow notifications in your device or browser settings to receive task reminders.')
          return
        }

        if (Capacitor.isNativePlatform()) {
          await LocalNotifications.registerActionTypes({
            types: [
              {
                id: REMINDER_ACTION_TYPE,
                actions: [
                  { id: 'mark-done', title: 'Mark as done' },
                  { id: 'reschedule', title: `Reschedule +${quickRescheduleLabel(savedQuickReschedule)}` },
                ],
              },
            ],
          })
        }

        let exactAlarmAllowed = false
        if (Capacitor.getPlatform() === 'android') {
          try {
            const { exact_alarm } = await LocalNotifications.checkExactNotificationSetting()
            exactAlarmAllowed = exact_alarm === 'granted'
          } catch (error) {
            console.error('Unable to check exact alarm permission', error)
          }
        }

        const notifications = getTaskReminders(currentItems, Date.now())
          .filter(
            (reminder) =>
              Capacitor.isNativePlatform() || reminder.at.getTime() <= reminderClock + WEB_REMINDER_HORIZON_MS
          )
          .map((reminder) => ({
            id: reminder.id,
            title: reminder.kind === 'day-before' ? 'Task due tomorrow' : 'Task due today',
            body: reminder.title,
            schedule: { at: reminder.at },
            foreground: true,
            actionTypeId: REMINDER_ACTION_TYPE,
            isExactNotification: exactAlarmAllowed,
            extra: { itemUid: reminder.itemUid, reminderKind: reminder.kind },
          }))
        const scheduleResult = notifications.length
          ? await LocalNotifications.schedule({ notifications })
          : undefined

        if (scheduleResult?.warning) {
          setReminderMessage(scheduleResult.warning.message)
        } else if (Capacitor.getPlatform() === 'android' && !exactAlarmAllowed) {
          setReminderMessage('Reminders are enabled, but Android may deliver them later than midnight without exact-alarm access.')
        } else {
          setReminderMessage('')
        }
      })
      .catch((error: unknown) => {
        console.error('Unable to schedule task reminders', error)
        setReminderMessage('Could not update task reminders. Check notification permissions and try again.')
      })
  }, [items, reminderClock, remindersEnabled, savedQuickReschedule])

  const live = items ?? []
  const subtaskProgress = new Map<string, { total: number; done: number }>()
  live.forEach((item) => {
    if (!item.parentId || item.deletedAt) return
    const progress = subtaskProgress.get(item.parentId) ?? { total: 0, done: 0 }
    progress.total += 1
    if (item.doneAt) progress.done += 1
    subtaskProgress.set(item.parentId, progress)
  })
  const progressFor = (item: Item) => {
    if (!item.progressFromSubtasks) return item.progress
    const progress = subtaskProgress.get(item.uid)
    return progress ? Math.round((progress.done / progress.total) * 100) : 0
  }
  const projects = lists.filter((project) => !project.archivedAt)
  const archivedProjects = lists.filter((project) => !!project.archivedAt)
  const settingsDirty =
    darkMode !== savedDarkMode ||
    accent !== savedAccent ||
    timeFormat !== savedTimeFormat ||
    quickReschedule !== savedQuickReschedule
  const inView = (id: string) => (i: Item) =>
    id === 'all' ? true : id === 'tasks' ? i.isTask : id === 'notes' ? !i.isTask : i.listId === id
  const count = (id: string) => live.filter((i) => !i.parentId && inView(id)(i) && !i.doneAt).length
  const currentList = lists.find((l) => l.uid === view)
  const currentProjectArchived = !!currentList?.archivedAt
  const title =
    view === 'all' ? 'All' : view === 'tasks' ? 'Tasks' : view === 'notes' ? 'Notes' : currentList?.name ?? 'All'

  function navigate(id: string) {
    setView(id)
    setSettingsOpen(false)
    setViewTab('open')
    setAsTask(id === 'notes' ? false : DEFAULT_IS_TASK)
    setNavOpen(false)
    setOpenUid(null)
    setCaptureDetailsOpen(false)
  }

  function go(id: string) {
    if (settingsOpen && settingsDirty) {
      setPendingView(id)
      return
    }
    navigate(id)
  }

  function saveSettings() {
    window.localStorage.setItem(THEME_KEY, darkMode ? 'dark' : 'light')
    window.localStorage.setItem(ACCENT_KEY, accent)
    window.localStorage.setItem(TIME_FORMAT_KEY, timeFormat)
    window.localStorage.setItem(QUICK_RESCHEDULE_KEY, quickReschedule)
    setSavedDarkMode(darkMode)
    setSavedAccent(accent)
    setSavedTimeFormat(timeFormat)
    setSavedQuickReschedule(quickReschedule)

    if (pendingView !== null) navigate(pendingView)
    setPendingView(null)
  }

  async function enableTaskReminders() {
    setReminderMessage('')
    try {
      const { display } = await LocalNotifications.requestPermissions()
      setNotificationPermission(display)
      if (display !== 'granted') {
        setReminderMessage('Allow notifications in your device or browser settings to receive task reminders.')
        return
      }

      window.localStorage.setItem(REMINDERS_ENABLED_KEY, 'true')
      setRemindersEnabled(true)
      let exactAlarmAllowed = true
      if (Capacitor.getPlatform() === 'android') {
        try {
          const exactStatus = await LocalNotifications.checkExactNotificationSetting()
          exactAlarmAllowed = exactStatus.exact_alarm === 'granted'
        } catch (error) {
          console.error('Unable to check exact alarm access', error)
          exactAlarmAllowed = false
        }
      }

      setReminderClock(Date.now())
      setReminderMessage(
        exactAlarmAllowed
          ? 'Task reminders are enabled for all tasks with due dates.'
          : 'Reminders are enabled, but Android may deliver them later than midnight without exact-alarm access.'
      )
    } catch (error) {
      console.error('Unable to enable task reminders', error)
      setReminderMessage('Could not enable reminders. Check notification permissions and try again.')
    }
  }

  function disableTaskReminders() {
    window.localStorage.setItem(REMINDERS_ENABLED_KEY, 'false')
    setRemindersEnabled(false)
    setReminderMessage('')
  }

  async function enableVoiceInput() {
    const requestId = speechSetupId.current + 1
    speechSetupId.current = requestId
    setVoiceInputSetup(true)
    setVoiceMessage(
      Capacitor.getPlatform() === 'android'
        ? 'Checking on-device speech recognition…'
        : 'Preparing on-device speech recognition…'
    )
    try {
      if (Capacitor.getPlatform() === 'android') {
        const { available } = await AndroidSpeechRecognition.isAvailable()
        if (!available) throw new Error('On-device speech recognition is not available on this device.')
        await AndroidSpeechRecognition.requestMicrophonePermission()
      } else {
        const installed = await installOnDeviceSpeechModel(navigator.language || 'en-US')
        if (!installed) throw new Error('The offline speech model could not be installed.')
      }
      if (requestId !== speechSetupId.current) return
      window.localStorage.setItem(VOICE_INPUT_ENABLED_KEY, 'true')
      setVoiceInputEnabled(true)
      setVoiceMessage('')
    } catch (error) {
      if (requestId !== speechSetupId.current) return
      console.error('Unable to prepare on-device speech recognition', error)
      setVoiceMessage(
        error instanceof Error && error.message.includes('not available')
          ? error.message
          : Capacitor.getPlatform() === 'android'
            ? 'Could not enable on-device speech recognition. Check microphone permission and try again.'
            : error instanceof Error && error.message.includes('not supported')
              ? error.message
              : 'Could not prepare on-device speech recognition. Check your connection and try again.'
      )
    } finally {
      if (requestId === speechSetupId.current) setVoiceInputSetup(false)
    }
  }

  function disableVoiceInput() {
    speechSetupId.current += 1
    stopVoiceCapture()
    setVoiceRecording(false)
    setVoiceInputSetup(false)
    setVoiceInputEnabled(false)
    setVoiceMessage('')
    window.localStorage.setItem(VOICE_INPUT_ENABLED_KEY, 'false')
  }

  function startVoiceCapture() {
    if (!voiceInputEnabled || speechRecognition.current || androidSpeechStarting.current) return
    if (Capacitor.getPlatform() === 'android') {
      void startAndroidVoiceCapture()
      return
    }
    try {
      const recognition = createOnDeviceSpeechRecognition(navigator.language || 'en-US')
      recognition.onresult = (event) => {
        let transcript = ''
        for (let index = 0; index < event.results.length; index += 1) {
          transcript += event.results[index]?.[0]?.transcript ?? ''
        }
        setText(transcript)
      }
      recognition.onerror = (event) => {
        console.error('On-device speech recognition failed', event.error)
        setVoiceMessage(
          event.error === 'not-allowed' || event.error === 'audio-capture'
            ? 'Allow microphone access to use voice input.'
            : event.error === 'language-not-supported' ||
                event.error === 'language-unavailable' ||
                event.error === 'service-not-allowed'
              ? 'The on-device speech model is unavailable for this language.'
              : 'Voice recognition failed. Please try again.'
        )
      }
      recognition.onend = () => {
        speechRecognition.current = null
        speechStopRequested.current = false
        setVoiceRecording(false)
      }
      speechRecognition.current = recognition
      speechStopRequested.current = false
      setVoiceMessage('')
      setVoiceRecording(true)
      recognition.start()
    } catch (error) {
      console.error('Unable to start on-device speech recognition', error)
      speechRecognition.current = null
      speechStopRequested.current = false
      setVoiceRecording(false)
      setVoiceMessage('Could not start voice recognition. Check microphone access and try again.')
    }
  }

  async function startAndroidVoiceCapture() {
    androidSpeechStarting.current = true
    try {
      const handles = await Promise.all([
        AndroidSpeechRecognition.addListener('recognitionResult', ({ transcript }) => setText(transcript)),
        AndroidSpeechRecognition.addListener('recognitionError', ({ code }) => {
          setVoiceMessage(
            code === 9
              ? 'Allow microphone access to use voice input.'
              : code === 12 || code === 13
                ? 'The on-device speech model is unavailable for this language.'
                : 'Voice recognition failed. Please try again.'
          )
        }),
        AndroidSpeechRecognition.addListener('recognitionEnd', () => {
          androidSpeechStarting.current = false
          setVoiceRecording(false)
          removeAndroidSpeechListeners()
        }),
      ])
      androidSpeechListeners.current = handles
      setVoiceMessage('')
      setVoiceRecording(true)
      await AndroidSpeechRecognition.start({ language: navigator.language || 'en-US' })
    } catch (error) {
      console.error('Unable to start on-device speech recognition', error)
      androidSpeechStarting.current = false
      setVoiceRecording(false)
      removeAndroidSpeechListeners()
      setVoiceMessage(
        error instanceof Error && error.message.includes('permission')
          ? 'Allow microphone access to use voice input.'
          : 'Could not start on-device voice recognition. Check your speech service and try again.'
      )
    }
  }

  function removeAndroidSpeechListeners() {
    const listeners = androidSpeechListeners.current
    androidSpeechListeners.current = []
    listeners.forEach((listener) => void listener.remove())
  }

  function stopVoiceCapture() {
    if (Capacitor.getPlatform() === 'android') {
      if (!androidSpeechStarting.current) return
      void AndroidSpeechRecognition.stop().catch((error: unknown) => {
        console.error('Unable to stop on-device speech recognition', error)
        androidSpeechStarting.current = false
        setVoiceRecording(false)
        removeAndroidSpeechListeners()
        setVoiceMessage('Could not stop voice recognition. Please try again.')
      })
      return
    }
    if (!speechRecognition.current || speechStopRequested.current) return
    speechStopRequested.current = true
    try {
      speechRecognition.current.stop()
    } catch (error) {
      console.error('Unable to stop on-device speech recognition', error)
      speechRecognition.current = null
      speechStopRequested.current = false
      setVoiceRecording(false)
      setVoiceMessage('Could not stop voice recognition. Please try again.')
    }
  }

  function discardSettings() {
    setDarkMode(savedDarkMode)
    setAccent(savedAccent)
    setTimeFormat(savedTimeFormat)
    setQuickReschedule(savedQuickReschedule)
    if (pendingView !== null) navigate(pendingView)
    setPendingView(null)
  }

  function toggleSidebar() {
    if (window.matchMedia('(min-width: 760px)').matches) {
      setSidebarCollapsed((collapsed) => !collapsed)
    } else {
      setNavOpen((open) => !open)
    }
  }

  function openSettings() {
    setSettingsOpen(true)
    setNavOpen(false)
    setOpenUid(null)
  }

  function clearProjectHold() {
    window.clearTimeout(projectHoldTimer.current)
    projectHoldOrigin.current = null
  }

  async function setProjectArchived(uid: string, archived: boolean, archiveItems = false) {
    await archiveList(uid, archived, archiveItems)
    setDeleteProjectUid(null)
    if (archived && view === uid) navigate('all')
  }

  function showUndo(u: Undo) {
    setUndo(u)
    window.clearTimeout(undoTimer.current)
    undoTimer.current = window.setTimeout(() => setUndo(null), 5000)
  }

  function toggle(item: Item) {
    if (item.doneAt) {
      patch(item.uid, { doneAt: null })
      return
    }
    navigator.vibrate?.(10)
    patch(item.uid, { doneAt: Date.now() })
    // keep the row on screen while the check-off animation plays
    setFading((s) => new Set(s).add(item.uid))
    window.setTimeout(
      () =>
        setFading((s) => {
          const n = new Set(s)
          n.delete(item.uid)
          return n
        }),
      700
    )
    showUndo({ uid: item.uid, kind: 'done' })
  }

  async function onUndo() {
    if (!undo) return
    await patch(undo.uid, undo.kind === 'done' ? { doneAt: null } : { deletedAt: null })
    if (undo.kind === 'deleted' && undo.relatedUids?.length) {
      await Promise.all(undo.relatedUids.map((uid) => patch(uid, { parentId: undo.uid })))
    }
    setFading((s) => {
      const n = new Set(s)
      n.delete(undo.uid)
      return n
    })
    setUndo(null)
  }

  async function remove(uid: string) {
    const relatedUids = await deleteItem(uid)
    setConfirmUid(null)
    setOpenUid(null)
    showUndo({ uid, kind: 'deleted', relatedUids })
  }

  async function submit() {
    if (asTask && !dateConfirmationPending) {
      const detectedDue = extractTaskDueFromText(text)
      if (detectedDue) {
        setText(detectedDue.text)
        setCaptureDueDate(detectedDue.date)
        setCaptureDueTime(detectedDue.time)
        setCaptureDetailsOpen(true)
        setDateConfirmationPending(true)
        setCaptureNotice(
          detectedDue.text
            ? 'Due date added. Review it, then send again to confirm.'
            : 'Add a task name, then send again to confirm.'
        )
        return
      }
    }

    await addItem(text, asTask, currentList ? currentList.uid : null, {
      body: captureBody,
      due: joinDue(captureDueDate, captureDueTime),
      priority: capturePriority,
    })
    setText('')
    setCaptureBody('')
    setCaptureDueDate('')
    setCaptureDueTime('')
    setCapturePriority(0)
    setDateConfirmationPending(false)
    setCaptureNotice('')
    setCaptureDetailsOpen(false)
    setVoiceMessage('')
    setViewTab('open') // so the new item is visible
  }

  async function submitList() {
    const uid = await addList(newList)
    setNewList('')
    if (uid) go(uid)
  }

  const openItems = live
    .filter((i) => !i.parentId && inView(view)(i) && (!i.doneAt || fading.has(i.uid)))
    .sort(compareItemsByManualOrder)
  const doneItems = live
    .filter((i) => !i.parentId && inView(view)(i) && i.isTask && i.doneAt && !fading.has(i.uid))
    .sort(compareItemsByManualOrder)
  const archivedItems = live
    .filter((i) => !i.parentId && inView(view)(i) && !i.isTask && i.doneAt && !fading.has(i.uid))
    .sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))
  const shown = viewTab === 'done' ? doneItems : viewTab === 'archived' ? archivedItems : openItems
  const visibleTaskIds = shown.filter((item) => item.isTask).map((item) => item.uid)
  const dragOrderIndex = draggedTaskIds
    ? new Map(draggedTaskIds.map((uid, index) => [uid, index]))
    : null
  const displayedItems = draggedTaskIds
    ? [...shown].sort((a, b) => {
        const aOrder = dragOrderIndex?.get(a.uid)
        const bOrder = dragOrderIndex?.get(b.uid)
        if (aOrder !== undefined && bOrder !== undefined) return aOrder - bOrder
        return compareItemsByManualOrder(a, b)
      })
    : shown

  let empty = ''
  if (items) {
    if (viewTab === 'done') {
      if (doneItems.length === 0) empty = 'Nothing completed yet.'
    } else if (viewTab === 'archived') {
      if (archivedItems.length === 0) empty = 'Nothing archived yet.'
    } else if (openItems.length === 0) {
      empty =
        doneItems.length ? 'All done.' : view === 'notes' && archivedItems.length ? 'Nothing active.' : 'Empty for now. Add something below.'
    }
  }

  const opened = live.find((i) => i.uid === openUid)
  const confirming = live.find((i) => i.uid === confirmUid)
  const projectToDelete = lists.find((l) => l.uid === deleteProjectUid)
  const projectsForItem = opened
    ? lists.filter((project) => !project.archivedAt || project.uid === opened.listId)
    : projects
  const fine = window.matchMedia('(pointer: fine)').matches
  const hasTasks = live.some((item) => item.isTask && !item.parentId)

  function startTaskReorder(uid: string) {
    if (!visibleTaskIds.includes(uid) || visibleTaskIds.length < 2) return
    const order = [...visibleTaskIds]
    draggedTaskIdsRef.current = order
    initialDraggedTaskIdsRef.current = order
    setDraggedTaskUid(uid)
    setDraggedTaskIds(order)
  }

  function moveTaskDuringDrag(uid: string, clientX: number, clientY: number) {
    const currentOrder = draggedTaskIdsRef.current
    if (!currentOrder) return

    const target = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-item-uid]')
    const targetUid = target?.dataset.itemUid
    if (!target || !targetUid || targetUid === uid) return

    const sourceIndex = currentOrder.indexOf(uid)
    const targetIndex = currentOrder.indexOf(targetUid)
    if (sourceIndex < 0 || targetIndex < 0) return

    const rect = target.getBoundingClientRect()
    const insertIndex = targetIndex + (clientY < rect.top + rect.height / 2 ? 0 : 1)
    const nextOrder = [...currentOrder]
    nextOrder.splice(sourceIndex, 1)
    nextOrder.splice(sourceIndex < insertIndex ? insertIndex - 1 : insertIndex, 0, uid)
    if (nextOrder.every((itemUid, index) => itemUid === currentOrder[index])) return

    draggedTaskIdsRef.current = nextOrder
    setDraggedTaskIds(nextOrder)
  }

  function cancelTaskReorder() {
    draggedTaskIdsRef.current = null
    initialDraggedTaskIdsRef.current = null
    setDraggedTaskUid(null)
    setDraggedTaskIds(null)
  }

  async function saveVisibleTaskOrder(visibleOrder: string[]) {
    const visibleIds = new Set(visibleOrder)
    const allTasks = live
      .filter((item) => item.isTask && !item.parentId)
      .sort(compareItemsByManualOrder)
    let visibleIndex = 0
    const fullOrder = allTasks.map((item) => {
      if (!visibleIds.has(item.uid)) return item.uid
      const nextUid = visibleOrder[visibleIndex]
      if (!nextUid) throw new Error('Visible task order no longer matches the current task list')
      visibleIndex += 1
      return nextUid
    })
    if (visibleIndex !== visibleOrder.length) {
      throw new Error('Visible task order contains items outside the current task list')
    }
    await saveTaskOrder(fullOrder)
  }

  async function finishTaskReorder() {
    const initialOrder = initialDraggedTaskIdsRef.current
    const finalOrder = draggedTaskIdsRef.current
    try {
      if (
        initialOrder &&
        finalOrder &&
        initialOrder.some((uid, index) => uid !== finalOrder[index])
      ) {
        await saveVisibleTaskOrder(finalOrder)
      }
    } catch (error) {
      console.error('Unable to save task order', error)
    } finally {
      cancelTaskReorder()
    }
  }

  async function autoOrderTasks() {
    try {
      const taskOrder = live
        .filter((item) => item.isTask && !item.parentId)
        .sort(compareItemsByDueAndPriority)
        .map((item) => item.uid)
      await saveTaskOrder(taskOrder)
      setAutoOrderConfirmationOpen(false)
    } catch (error) {
      console.error('Unable to auto-order tasks', error)
    }
  }

  function moveTaskByKeyboard(uid: string, offset: -1 | 1) {
    const order = [...visibleTaskIds]
    const sourceIndex = order.indexOf(uid)
    const targetIndex = sourceIndex + offset
    if (sourceIndex < 0 || targetIndex < 0 || targetIndex >= order.length) return
    order.splice(sourceIndex, 1)
    order.splice(targetIndex, 0, uid)
    void saveVisibleTaskOrder(order).catch((error: unknown) => {
      console.error('Unable to save task order', error)
    })
  }

  const row = (i: Item) => (
    <ItemRow
      key={i.uid}
      item={i}
      now={now}
      progress={progressFor(i)}
      leaving={fading.has(i.uid)}
      canReorder={i.isTask && visibleTaskIds.length > 1}
      dragging={draggedTaskUid === i.uid}
      onReorderStart={startTaskReorder}
      onReorderMove={moveTaskDuringDrag}
      onReorderEnd={() => void finishTaskReorder()}
      onReorderCancel={cancelTaskReorder}
      onReorderByKeyboard={moveTaskByKeyboard}
      onToggle={() => toggle(i)}
      onArchive={() => patch(i.uid, { doneAt: i.doneAt ? null : Date.now() })}
      onOpen={() => setOpenUid(i.uid)}
      onAskDelete={() => setConfirmUid(i.uid)}
    />
  )

  const projectRow = (project: List) => (
    <div className="project-entry" key={project.uid}>
      <button
        className={`project-link${view === project.uid ? ' on' : ''}`}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          clearProjectHold()
          heldProjectUid.current = null
          projectHoldOrigin.current = { x: event.clientX, y: event.clientY }
          projectHoldTimer.current = window.setTimeout(() => {
            heldProjectUid.current = project.uid
            setDeleteProjectUid(project.uid)
          }, 500)
        }}
        onPointerMove={(event) => {
          const origin = projectHoldOrigin.current
          if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) clearProjectHold()
        }}
        onPointerUp={clearProjectHold}
        onPointerCancel={clearProjectHold}
        onPointerLeave={clearProjectHold}
        onContextMenu={(event) => {
          event.preventDefault()
          clearProjectHold()
          heldProjectUid.current = project.uid
          setDeleteProjectUid(project.uid)
        }}
        onClick={() => {
          if (heldProjectUid.current === project.uid) {
            heldProjectUid.current = null
            return
          }
          go(project.uid)
        }}
      >
        {project.name} <small>{count(project.uid) || ''}</small>
      </button>
    </div>
  )

  return (
    <div
      className={`app${sidebarCollapsed ? ' sidebar-collapsed' : ''}${opened ? ' item-open' : ''}`}
      onTouchStart={(event) => {
        if (window.matchMedia('(min-width: 760px)').matches) return
        if (event.target instanceof Element && event.target.closest('.drag-handle')) return
        const touch = event.touches[0]
        if (!touch) return
        const inGestureArea = navOpen ? touch.clientX <= 264 : touch.clientX <= 36
        touchStart.current = inGestureArea ? { x: touch.clientX, y: touch.clientY } : null
      }}
      onTouchEnd={(event) => {
        const start = touchStart.current
        touchStart.current = null
        const touch = event.changedTouches[0]
        if (!start || !touch) return
        const deltaX = touch.clientX - start.x
        const deltaY = touch.clientY - start.y
        if (Math.abs(deltaX) < 60 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return
        if (!navOpen && deltaX > 0) setNavOpen(true)
        if (navOpen && deltaX < 0) setNavOpen(false)
      }}
    >
      <nav className={`nav${navOpen ? ' open' : ''}${sidebarCollapsed ? ' collapsed' : ''}`} aria-label="Views and projects">
        <div className="brand">
          <div className="brand-name">
            <Logo />
            <span>Pocket</span>
          </div>
          <button className="sidebar-toggle" onClick={toggleSidebar} aria-label="Toggle sidebar">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M3 5h14M3 10h14M3 15h14" />
            </svg>
          </button>
        </div>
        <button className={view === 'all' ? 'on' : ''} onClick={() => go('all')}>
          All <small>{count('all') || ''}</small>
        </button>
        <button className={view === 'tasks' ? 'on' : ''} onClick={() => go('tasks')}>
          Tasks <small>{count('tasks') || ''}</small>
        </button>
        <button className={view === 'notes' ? 'on' : ''} onClick={() => go('notes')}>
          Notes <small>{count('notes') || ''}</small>
        </button>
        {(projects.length > 0 || archivedProjects.length > 0) && <hr className="project-separator" />}
        {projects.map(projectRow)}
        {archivedProjects.length > 0 && (
          <div className="archived-projects">
            <button
              className="nav-section-toggle"
              aria-expanded={archivedProjectsOpen}
              onClick={() => setArchivedProjectsOpen((open) => !open)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="m6 4 4 4-4 4" />
              </svg>
              Archived projects <small>{archivedProjects.length}</small>
            </button>
            {archivedProjectsOpen && archivedProjects.map(projectRow)}
          </div>
        )}
        <input
          className="new-list"
          value={newList}
          onChange={(e) => setNewList(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submitList()}
          placeholder="New project"
          aria-label="New project"
        />
        <button
          className={`settings-link${settingsOpen ? ' on' : ''}`}
          onClick={openSettings}
          aria-label="Settings"
          title="Settings"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M10 2.8h4l.6 2.1a7.8 7.8 0 0 1 1.8.8l2-.9 2 3.5-1.6 1.6a7.8 7.8 0 0 1 0 2.1l1.6 1.6-2 3.5-2-.9a7.8 7.8 0 0 1-1.8.8l-.6 2.1h-4l-.6-2.1a7.8 7.8 0 0 1-1.8-.8l-2 .9-2-3.5 1.6-1.6a7.8 7.8 0 0 1 0-2.1L3.6 8.3l2-3.5 2 .9a7.8 7.8 0 0 1 1.8-.8l.6-2.1Z" />
            <circle cx="12" cy="11" r="3" />
          </svg>
        </button>
      </nav>
      {navOpen && <div className="scrim" onClick={() => setNavOpen(false)} />}
      <button
        className={`edge-toggle${navOpen ? ' nav-open' : ''}${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}
        onClick={toggleSidebar}
        aria-label="Open sidebar"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>

      <main>
        <header>
          <h1>{settingsOpen ? 'Settings' : title}</h1>
          {!settingsOpen && <FirebaseSyncIndicator state={firebase.indicatorState} />}
          {settingsOpen && settingsDirty && (
            <button className="save-settings" onClick={saveSettings}>
              Save
            </button>
          )}
          {!settingsOpen && view !== 'notes' && (
            <button
              className="quiet auto-order"
              disabled={!hasTasks}
              title="Restore due-date and priority order for all tasks"
              onClick={() => setAutoOrderConfirmationOpen(true)}
            >
              Auto order
            </button>
          )}
          {!settingsOpen && currentList && (
            <button className="quiet" onClick={() => setDeleteProjectUid(currentList.uid)}>
              Delete project
            </button>
          )}
        </header>

        {settingsOpen ? (
          <section className="settings" aria-label="Settings">
            <section className="settings-section" aria-labelledby="appearance-heading">
              <h2 id="appearance-heading">Appearance</h2>
              <label className="setting-row">
                <span>
                  <strong>Dark mode</strong>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={darkMode}
                  onChange={(e) => setDarkMode(e.target.checked)}
                  aria-label="Dark mode"
                />
                <span className="setting-switch" aria-hidden="true" />
              </label>
              <div className="setting-group">
                <strong>Accent color</strong>
                <div className="accent-options" role="group" aria-label="Accent color">
                  {ACCENT_OPTIONS.map((option) => (
                    <button
                      type="button"
                      key={option.id}
                      className={`accent-option${accent === option.id ? ' selected' : ''}`}
                      aria-pressed={accent === option.id}
                      onClick={() => setAccent(option.id)}
                    >
                      <span
                        className="accent-swatch"
                        style={{ backgroundColor: darkMode ? option.dark : option.light }}
                        aria-hidden="true"
                      />
                      {option.name}
                    </button>
                  ))}
                </div>
              </div>
              <label className="setting-row">
                <span>
                  <strong>Time format</strong>
                </span>
                <Dropdown
                  value={timeFormat}
                  onChange={(value) => setTimeFormat(value === '12h' ? '12h' : '24h')}
                  ariaLabel="Time format"
                  options={[
                    { value: '12h', label: '12-hour' },
                    { value: '24h', label: '24-hour' },
                  ]}
                />
              </label>
            </section>
            <section className="settings-section" aria-labelledby="voice-input-heading">
              <h2 id="voice-input-heading">Voice Input</h2>
              <p className="setting-description">
                Transcribed on-device. A language model may download the first time.
              </p>
              <label className="setting-row">
                <span>
                  <strong>Voice input</strong>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={voiceInputEnabled}
                  disabled={voiceInputSetup}
                  onChange={(event) => {
                    if (event.target.checked) void enableVoiceInput()
                    else disableVoiceInput()
                  }}
                  aria-label="Voice input"
                />
                <span className="setting-switch" aria-hidden="true" />
              </label>
              {voiceMessage && <p className="voice-status" role="status">{voiceMessage}</p>}
            </section>
            <section className="settings-section" aria-labelledby="reminders-heading">
              <h2 id="reminders-heading">Task Reminders</h2>
              <label className="setting-row">
                <span>
                  <strong>Enabled</strong>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={remindersEnabled}
                  disabled={!remindersEnabled && notificationPermission === 'unavailable'}
                  onChange={(event) => {
                    if (event.target.checked) void enableTaskReminders()
                    else disableTaskReminders()
                  }}
                  aria-label="Enable task reminders"
                />
                <span className="setting-switch" aria-hidden="true" />
              </label>
              {remindersEnabled &&
                notificationPermission !== 'granted' &&
                notificationPermission !== 'unavailable' && (
                  <button type="button" className="permission-action" onClick={() => void enableTaskReminders()}>
                    Allow notifications
                  </button>
                )}
              {reminderMessage && <p className="reminder-status" role="status">{reminderMessage}</p>}
              <label className="setting-row">
                <span>
                  <strong>Reschedule after</strong>
                </span>
                <Dropdown
                  value={quickReschedule}
                  onChange={(value) => {
                    if (value === 'day' || value === 'week' || value === 'month' || value === 'year') {
                      setQuickReschedule(value)
                    }
                  }}
                  ariaLabel="Quick reschedule interval"
                  options={[
                    { value: 'day', label: '1 day' },
                    { value: 'week', label: '1 week' },
                    { value: 'month', label: '1 month' },
                    { value: 'year', label: '1 year' },
                  ]}
                />
              </label>
            </section>
            <FirebaseSettings firebase={firebase} />
            <footer className="settings-footer">
              <a href="https://github.com/jwt2706/pocket" target="_blank" rel="noreferrer">
                Pocket on GitHub
              </a>
              <span>Version {APP_VERSION}</span>
              <span>© {new Date().getFullYear()} jwt2706</span>
            </footer>
          </section>
        ) : (
          <>
            {(view === 'all' || view === 'tasks' || view === 'notes' || currentList) && (
              <div className="tabs" role="tablist" aria-label="Filter">
                <button role="tab" aria-selected={viewTab === 'open'} onClick={() => setViewTab('open')}>
                  {view === 'notes' ? 'Active' : 'To do'}
                </button>
                {view === 'notes' ? (
                  <button role="tab" aria-selected={viewTab === 'archived'} onClick={() => setViewTab('archived')}>
                    Archived <small>{archivedItems.length || ''}</small>
                  </button>
                ) : (
                  <button role="tab" aria-selected={viewTab === 'done'} onClick={() => setViewTab('done')}>
                    Completed <small>{doneItems.length || ''}</small>
                  </button>
                )}
              </div>
            )}

            {empty && <p className="empty">{empty}</p>}

            <ul>{displayedItems.map(row)}</ul>

            {!currentProjectArchived && (
              <form
                className="capture"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submit()
                }}
              >
                <div className="mode-picker" ref={modePickerRef}>
                  <button
                    type="button"
                    className="mode-toggle"
                    onClick={() => setModeMenuOpen((open) => !open)}
                    aria-label={`Item type: ${asTask ? 'Task' : 'Note'}`}
                    aria-haspopup="true"
                    aria-expanded={modeMenuOpen}
                  >
                    {asTask ? (
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <rect x="4" y="4" width="16" height="16" rx="4" />
                        <path d="m8 12 2.5 2.5L16 9" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z" />
                        <path d="M14 3.5V8h4M9 12h6M9 16h6" />
                      </svg>
                    )}
                  </button>
                  {modeMenuOpen && (
                    <div className="mode-menu" aria-label="Choose task or note">
                      <button
                        type="button"
                        aria-pressed={asTask}
                        onClick={() => {
                          setAsTask(true)
                          setModeMenuOpen(false)
                        }}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <rect x="4" y="4" width="16" height="16" rx="4" />
                          <path d="m8 12 2.5 2.5L16 9" />
                        </svg>
                        Task
                      </button>
                      <button
                        type="button"
                        aria-pressed={!asTask}
                        onClick={() => {
                          setAsTask(false)
                          setModeMenuOpen(false)
                          setCaptureDetailsOpen(false)
                          if (dateConfirmationPending) {
                            setCaptureDueDate('')
                            setCaptureDueTime('')
                            setDateConfirmationPending(false)
                            setCaptureNotice('')
                          }
                        }}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20z" />
                          <path d="M14 3.5V8h4M9 12h6M9 16h6" />
                        </svg>
                        Note
                      </button>
                    </div>
                  )}
              </div>
              <input
                value={text}
                onChange={(event) => {
                  if (speechRecognition.current) stopVoiceCapture()
                  setText(event.target.value)
                  setVoiceMessage('')
                  if (dateConfirmationPending) {
                    setCaptureNotice(
                      event.target.value.trim()
                        ? 'Due date added. Review it, then send again to confirm.'
                        : 'Add a task name, then send again to confirm.'
                    )
                  }
                }}
                placeholder={asTask ? 'Add a task' : 'Add a note'}
                aria-label="Add an item"
                autoFocus={fine}
              />
              {asTask && (
                <div className="capture-details" ref={captureDetailsRef}>
                  <button
                    type="button"
                    className="capture-details-toggle"
                    aria-label="Add task details"
                    aria-expanded={captureDetailsOpen}
                    aria-haspopup="dialog"
                    onClick={() => setCaptureDetailsOpen((open) => !open)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1" />
                      <circle cx="15" cy="6" r="2" />
                      <circle cx="9" cy="12" r="2" />
                      <circle cx="17" cy="18" r="2" />
                    </svg>
                  </button>
                  {captureDetailsOpen && (
                    <div className="capture-details-popover fields" role="dialog" aria-label="Task details">
                      <textarea
                        className="capture-description"
                        value={captureBody}
                        onChange={(event) => setCaptureBody(event.target.value)}
                        placeholder="Description (optional)"
                        aria-label="Description"
                      />
                      <div className="field">
                        <span>Due</span>
                        <DatePicker
                          value={captureDueDate}
                          onChange={(date) => {
                            setCaptureDueDate(date)
                            if (!date) setCaptureDueTime('')
                          }}
                        />
                      </div>
                      {captureDueDate && (
                        <div className="field">
                          <span>Time</span>
                          <TimePicker value={captureDueTime} onChange={setCaptureDueTime} format={timeFormat} />
                        </div>
                      )}
                      <div className="field">
                        <span>Priority</span>
                        <PriorityPicker value={capturePriority} onChange={setCapturePriority} />
                      </div>
                    </div>
                  )}
                </div>
              )}
              {voiceInputEnabled && (!text.length || voiceRecording) ? (
                <button
                  type="button"
                  className={`submit-item voice-button${voiceRecording ? ' recording' : ''}`}
                  aria-label={voiceRecording ? 'Release to finish voice input' : 'Hold to dictate'}
                  title={voiceRecording ? 'Release to finish voice input' : 'Hold to dictate'}
                  aria-pressed={voiceRecording}
                  onPointerDown={(event) => {
                    event.preventDefault()
                    event.currentTarget.setPointerCapture(event.pointerId)
                    startVoiceCapture()
                  }}
                  onPointerUp={stopVoiceCapture}
                  onPointerCancel={stopVoiceCapture}
                  onLostPointerCapture={stopVoiceCapture}
                  onKeyDown={(event) => {
                    if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
                      event.preventDefault()
                      startVoiceCapture()
                    }
                  }}
                  onKeyUp={(event) => {
                    if (event.key === ' ' || event.key === 'Enter') stopVoiceCapture()
                  }}
                  onContextMenu={(event) => event.preventDefault()}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="9" y="3" width="6" height="12" rx="3" />
                    <path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-4 0h8" />
                  </svg>
                </button>
              ) : (
                <button
                  type="submit"
                  className="submit-item"
                  aria-label={dateConfirmationPending ? 'Confirm due date and add item' : 'Add item'}
                  disabled={!text.trim()}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 19V5M6 11l6-6 6 6" />
                  </svg>
                </button>
              )}
              {(captureNotice || voiceMessage) && (
                <p className="voice-status capture-status" role="status">
                  {captureNotice || voiceMessage}
                </p>
              )}
            </form>
            )}
          </>
        )}
      </main>

      <FirebaseConflictPrompt firebase={firebase} />

      {opened && (
        <ItemDetail
          key={opened.uid}
          item={opened}
          lists={projectsForItem}
          timeFormat={timeFormat}
          onClose={() => setOpenUid(null)}
          onOpenSubtask={setOpenUid}
        />
      )}

      {confirming && (
        <ConfirmDelete item={confirming} onCancel={() => setConfirmUid(null)} onConfirm={() => remove(confirming.uid)} />
      )}

      {autoOrderConfirmationOpen && (
        <ConfirmDelete
          title="Auto-order all tasks?"
          description="This will replace the manual task order across all lists with due-date and priority order."
          confirmLabel="Auto-order"
          onCancel={() => setAutoOrderConfirmationOpen(false)}
          onConfirm={autoOrderTasks}
        />
      )}

      {projectToDelete && (
        <ConfirmDeleteProject
          projectName={projectToDelete.name}
          archived={!!projectToDelete.archivedAt}
          onCancel={() => setDeleteProjectUid(null)}
          onDelete={(deleteItems) => {
            setPendingProjectDelete({
              uid: projectToDelete.uid,
              name: projectToDelete.name,
              deleteItems,
            })
          }}
          onArchive={(archiveItems) =>
            setProjectArchived(projectToDelete.uid, !projectToDelete.archivedAt, archiveItems)
          }
        />
      )}

      {pendingProjectDelete && (
        <ConfirmDelete
          title="Delete this project permanently?"
          description={`Deleting ${pendingProjectDelete.name}${pendingProjectDelete.deleteItems ? ' and its tasks and notes' : ''} cannot be undone.`}
          confirmLabel="Delete permanently"
          onCancel={() => setPendingProjectDelete(null)}
          onConfirm={async () => {
            await removeList(pendingProjectDelete.uid, pendingProjectDelete.deleteItems)
            setPendingProjectDelete(null)
            setDeleteProjectUid(null)
            go('all')
          }}
        />
      )}

      {pendingView !== null && (
        <ConfirmSettingsChanges
          onCancel={() => setPendingView(null)}
          onDiscard={discardSettings}
          onSave={saveSettings}
        />
      )}

      {undo && (
        <div className="undo" role="status">
          <span>{undo.kind === 'done' ? 'Marked as done' : 'Deleted'}</span>
          <button onClick={onUndo}>Undo</button>
        </div>
      )}
    </div>
  )
}
