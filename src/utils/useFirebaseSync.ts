import { useEffect, useRef, useState } from 'react'
import { getFirebaseSyncState, getSyncSnapshot, saveFirebaseSnapshot } from './db'
import { mergeSnapshots, resolveSyncConflicts, type SyncMerge, type SyncSnapshot } from './syncMerge'
import { FIREBASE_CONFIG_KEY, parseFirebaseConfig } from './firebaseConfig'
import type { FirebaseOptions } from 'firebase/app'
import type { User } from 'firebase/auth'

type PendingCloudSync = {
  merge: SyncMerge
  remote: SyncSnapshot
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
  const [savedConfigText, setSavedConfigText] = useState(savedConfig.text)
  const [config, setConfig] = useState<FirebaseOptions | null>(savedConfig.config)
  const [configError, setConfigError] = useState(savedConfig.error)
  const [user, setUser] = useState<User | null>(null)
  const [status, setStatus] = useState(savedConfig.error)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PendingCloudSync | null>(null)
  const userRef = useRef<User | null>(null)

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

  function saveConfiguration(value: string) {
    const parsed = parseFirebaseConfig(value)
    window.localStorage.setItem(FIREBASE_CONFIG_KEY, value)
    setConfigText(value)
    setSavedConfigText(value)
    setConfigError('')
    setConfig(parsed)
    setUser(null)
    userRef.current = null
    setPending(null)
    setStatus('Firebase config saved. Sign in to connect your Pocket data.')
  }

  async function createAccount(email: string, password: string) {
    if (!config) throw new Error('Save a valid Firebase config first.')
    const { registerFirebaseUser } = await import('./firebaseCloud')
    await registerFirebaseUser(config, email, password)
  }

  async function signIn(email: string, password: string) {
    if (!config) throw new Error('Save a valid Firebase config first.')
    const { signInFirebaseUser } = await import('./firebaseCloud')
    await signInFirebaseUser(config, email, password)
  }

  async function signOut() {
    if (config) {
      const { signOutFirebaseUser } = await import('./firebaseCloud')
      await signOutFirebaseUser(config)
    }
    setPending(null)
    setStatus('Signed out.')
  }

  async function commitSnapshot(
    userId: string,
    activeConfig: FirebaseOptions,
    snapshot: SyncSnapshot,
    previous: SyncSnapshot
  ) {
    const { writeFirebaseSnapshot } = await import('./firebaseCloud')
    await writeFirebaseSnapshot(activeConfig, userId, snapshot, previous)
    const syncedAt = Date.now()
    await saveFirebaseSnapshot(`${activeConfig.projectId}:${userId}`, snapshot, syncedAt)
    setStatus(`Firebase data synced at ${new Date(syncedAt).toLocaleString()}.`)
  }

  async function syncNow() {
    const activeUser = userRef.current
    const activeConfig = config
    if (!activeConfig || !activeUser) throw new Error('Sign in to Firebase before syncing.')
    if (busy) throw new Error('A Firebase sync is already in progress.')

    setBusy(true)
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
        setPending({ merge, remote, userId: activeUser.uid, config: activeConfig })
        setStatus('Resolve the cloud conflicts to finish syncing.')
        return
      }
      await commitSnapshot(activeUser.uid, activeConfig, merge.snapshot, remote)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Unable to sync with Firebase.')
      throw error
    } finally {
      setBusy(false)
    }
  }

  async function resolveConflicts(choices: Record<string, 'local' | 'remote'>) {
    if (!pending) return
    setBusy(true)
    try {
      const snapshot = resolveSyncConflicts(pending.merge, choices)
      await commitSnapshot(pending.userId, pending.config, snapshot, pending.remote)
      setPending(null)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Unable to apply cloud conflict choices.')
      throw error
    } finally {
      setBusy(false)
    }
  }

  function cancelConflicts() {
    setPending(null)
    setStatus('Cloud sync cancelled.')
  }

  const syncStateId = user && config ? `${config.projectId}:${user.uid}` : null

  return {
    configText,
    configurationSaved: !!config && configText === savedConfigText,
    configError,
    setConfigText,
    saveConfiguration,
    user,
    syncStateId,
    status,
    busy,
    pending,
    createAccount,
    signIn,
    signOut,
    syncNow,
    resolveConflicts,
    cancelConflicts,
  }
}

export type FirebaseSyncManager = ReturnType<typeof useFirebaseSync>
