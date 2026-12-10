import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getFirebaseSyncState, getSyncSnapshot, saveFirebaseSnapshot } from './db'
import {
  mergeSnapshots,
  resolveSyncConflicts,
  type SyncMerge,
  type SyncSnapshot,
} from './syncMerge'
import { FIREBASE_CONFIG_KEY, parseFirebaseConfig } from './firebaseConfig'
import { getFirebaseErrorMessage } from './firebaseErrors'
import type { FirebaseOptions } from 'firebase/app'
import type { User } from 'firebase/auth'

export type FirebaseSyncIndicatorState =
  | 'unconfigured'
  | 'signed-out'
  | 'offline'
  | 'waiting'
  | 'syncing'
  | 'synced'
  | 'conflict'
  | 'error'

type PendingCloudSync = {
  merge: SyncMerge
  remote: SyncSnapshot
  local: SyncSnapshot
  userId: string
  config: FirebaseOptions
}

function readSavedConfig(): { text: string; config: FirebaseOptions | null; error: string } {
  const text = window.localStorage.getItem(FIREBASE_CONFIG_KEY) ?? ''
  if (!text) return { text, config: null, error: '' }
  try {
    return { text, config: parseFirebaseConfig(text), error: '' }
  } catch (error) {
    return { text, config: null, error: error instanceof Error ? error.message : 'Invalid Firebase config.' }
  }
}

export function useFirebaseSync() {
  const [savedConfig] = useState(readSavedConfig)
  const [configText, setConfigText] = useState(savedConfig.text)
  const [config, setConfig] = useState<FirebaseOptions | null>(savedConfig.config)
  const [configError, setConfigError] = useState(savedConfig.error)
  const [user, setUser] = useState<User | null>(null)
  const [status, setStatus] = useState(savedConfig.error)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PendingCloudSync | null>(null)
  const [online, setOnline] = useState(() => navigator.onLine)
  const [syncError, setSyncError] = useState(false)
  const userRef = useRef<User | null>(null)
  const busyRef = useRef(false)
  const rerunRef = useRef(false)
  const queueSyncRef = useRef<() => void>(() => {})
  const runSyncRef = useRef<() => Promise<boolean>>(async () => false)
  const activeUserId = user?.uid
  const syncStateId = user && config ? `${config.projectId}:${user.uid}` : null
  const syncState = useLiveQuery(
    () => syncStateId ? db.firebaseSyncState.get(syncStateId) : undefined,
    [syncStateId]
  )
  const localSnapshot = useLiveQuery(() => getSyncSnapshot(), [])

  useEffect(() => {
    if (!config) {
      userRef.current = null
      return
    }

    let active = true
    let unsubscribe: (() => void) | undefined
    void import('./firebaseCloud')
      .then(({ observeFirebaseAuth }) => {
        if (!active) return
        unsubscribe = observeFirebaseAuth(config, (nextUser) => {
          if (!active) return
          if (userRef.current?.uid !== nextUser?.uid) setPending(null)
          userRef.current = nextUser
          setUser(nextUser)
          setStatus(nextUser ? `Signed in as ${nextUser.email ?? nextUser.uid}.` : 'Not signed in.')
        })
      })
      .catch((error: unknown) => {
        if (active) setStatus(error instanceof Error ? error.message : 'Unable to connect to Firebase.')
      })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [config])

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true)
      queueSyncRef.current()
    }
    const handleOffline = () => setOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  function editConfig(value: string) {
    setConfigText(value)
    setConfigError('')
    setStatus('')
  }

  function clearStatus() {
    setStatus('')
  }

  async function connect(value: string, email: string, password: string): Promise<void> {
    const parsed = parseFirebaseConfig(value)
    window.localStorage.setItem(FIREBASE_CONFIG_KEY, value)
    setConfigText(value)
    setConfigError('')
    setConfig(parsed)
    setUser(null)
    userRef.current = null
    setPending(null)
    setSyncError(false)
    setStatus('Connecting to Firebase…')
    try {
      const { connectFirebaseUser } = await import('./firebaseCloud')
      await connectFirebaseUser(parsed, email, password)
      setStatus(`Signed in as ${email}.`)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Unable to connect to Firebase.')
      throw error
    }
  }

  async function signOut() {
    if (config) {
      const { signOutFirebaseUser } = await import('./firebaseCloud')
      await signOutFirebaseUser(config)
    }
    setPending(null)
    setSyncError(false)
    setStatus('Signed out.')
  }

  const commitSnapshot = useCallback(async (
    userId: string,
    activeConfig: FirebaseOptions,
    snapshot: SyncSnapshot,
    previous: SyncSnapshot,
    localAtStart: SyncSnapshot
  ) => {
    const { writeFirebaseSnapshot } = await import('./firebaseCloud')
    await writeFirebaseSnapshot(activeConfig, userId, snapshot, previous)
    const syncedAt = Date.now()
    await saveFirebaseSnapshot(`${activeConfig.projectId}:${userId}`, snapshot, syncedAt, localAtStart)
    setStatus(`Firebase data synced at ${new Date(syncedAt).toLocaleString()}.`)
  }, [])

  const syncNow = useCallback(async (): Promise<boolean> => {
    const activeUser = userRef.current
    const activeConfig = config
    if (!activeConfig || !activeUser) throw new Error('Sign in to Firebase before syncing.')
    if (pending) return false
    if (!navigator.onLine) {
      setOnline(false)
      return false
    }
    if (busyRef.current) {
      rerunRef.current = true
      return false
    }

    busyRef.current = true
    setBusy(true)
    setSyncError(false)
    setStatus('Syncing with Firebase…')
    try {
      const { readFirebaseSnapshot } = await import('./firebaseCloud')
      const [remote, local, storedState] = await Promise.all([
        readFirebaseSnapshot(activeConfig, activeUser.uid),
        getSyncSnapshot(),
        getFirebaseSyncState(`${activeConfig.projectId}:${activeUser.uid}`),
      ])
      const base = storedState?.baseline ?? { items: [], lists: [] }
      const merge = mergeSnapshots(base, local, remote)
      if (merge.conflicts.length) {
        setPending({ merge, remote, local, userId: activeUser.uid, config: activeConfig })
        setStatus('Resolve the cloud conflicts to finish syncing.')
        return false
      }
      await commitSnapshot(activeUser.uid, activeConfig, merge.snapshot, remote, local)
      return true
    } catch (error) {
      setSyncError(true)
      setStatus(getFirebaseErrorMessage(error))
      throw error
    } finally {
      busyRef.current = false
      setBusy(false)
      if (rerunRef.current) {
        rerunRef.current = false
        queueSyncRef.current()
      }
    }
  }, [config, pending, commitSnapshot])

  useEffect(() => {
    runSyncRef.current = syncNow
  }, [syncNow])

  useEffect(() => {
    if (!config || !activeUserId) {
      queueSyncRef.current = () => {}
      return
    }

    let active = true
    let debounce: number | undefined
    let unsubscribe: (() => void) | undefined
    const schedule = () => {
      if (!navigator.onLine) return
      if (debounce !== undefined) window.clearTimeout(debounce)
      debounce = window.setTimeout(() => {
        if (!active) return
        if (busyRef.current) {
          rerunRef.current = true
          return
        }
        void runSyncRef.current().catch(() => {})
      }, 450)
    }
    queueSyncRef.current = schedule

    void import('./firebaseCloud')
      .then(({ observeFirebaseChanges }) => {
        if (!active) return
        unsubscribe = observeFirebaseChanges(config, activeUserId, schedule, (error) => {
          if (!active) return
          setSyncError(true)
          setStatus(getFirebaseErrorMessage(error))
        })
        schedule()
      })
      .catch((error: unknown) => {
        if (!active) return
        setSyncError(true)
        setStatus(getFirebaseErrorMessage(error))
      })

    return () => {
      active = false
      if (debounce !== undefined) window.clearTimeout(debounce)
      unsubscribe?.()
      if (queueSyncRef.current === schedule) queueSyncRef.current = () => {}
    }
  }, [config, activeUserId])

  useEffect(() => {
    if (localSnapshot !== undefined) queueSyncRef.current()
  }, [localSnapshot])

  async function resolveConflicts(choices: Record<string, 'local' | 'remote'>) {
    if (!pending) return
    if (busyRef.current) throw new Error('A Firebase sync is already in progress.')
    busyRef.current = true
    setBusy(true)
    setSyncError(false)
    try {
      const snapshot = resolveSyncConflicts(pending.merge, choices)
      await commitSnapshot(pending.userId, pending.config, snapshot, pending.remote, pending.local)
      setPending(null)
    } catch (error) {
      setSyncError(true)
      setStatus(getFirebaseErrorMessage(error))
      throw error
    } finally {
      busyRef.current = false
      setBusy(false)
      if (rerunRef.current) {
        rerunRef.current = false
        queueSyncRef.current()
      }
    }
  }

  function cancelConflicts() {
    setPending(null)
    setStatus('Cloud sync cancelled.')
  }

  const indicatorState: FirebaseSyncIndicatorState = !config
    ? 'unconfigured'
    : !user
      ? 'signed-out'
      : !online
        ? 'offline'
        : pending
          ? 'conflict'
          : busy
            ? 'syncing'
            : syncError
              ? 'error'
              : syncState?.lastSyncAt
                ? 'synced'
                : 'waiting'

  return {
    configText,
    configError,
    editConfig,
    clearStatus,
    connect,
    user,
    syncStateId,
    indicatorState,
    status,
    busy,
    pending,
    signOut,
    resolveConflicts,
    cancelConflicts,
  }
}

export type FirebaseSyncManager = ReturnType<typeof useFirebaseSync>
