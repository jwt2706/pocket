import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../utils/db'
import { getFirebaseErrorMessage } from '../utils/firebaseErrors'
import type { FirebaseSyncManager } from '../utils/useFirebaseSync'

export default function FirebaseSettings({ firebase }: { firebase: FirebaseSyncManager }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [action, setAction] = useState<'connect' | 'sync' | 'signout' | null>(null)
  const [feedback, setFeedback] = useState<{
    kind: 'status' | 'success' | 'error'
    message: string
  } | null>(null)
  const lastSync = useLiveQuery(
    () => firebase.syncStateId ? db.firebaseSyncState.get(firebase.syncStateId) : undefined,
    [firebase.syncStateId]
  )

  async function connect() {
    setAction('connect')
    setFeedback({ kind: 'status', message: 'Saving config and signing in…' })
    try {
      await firebase.connect(firebase.configText, email.trim(), password)
      setPassword('')
      setFeedback({
        kind: 'success',
        message: 'Signed in. Select Sync now to sync your items.',
      })
    } catch (error) {
      setFeedback({ kind: 'error', message: getFirebaseErrorMessage(error) })
    } finally {
      setAction(null)
    }
  }

  async function syncNow() {
    setAction('sync')
    setFeedback({ kind: 'status', message: 'Syncing with Firebase…' })
    try {
      const synced = await firebase.syncNow()
      setFeedback(synced
        ? { kind: 'success', message: 'Synced successfully.' }
        : { kind: 'status', message: 'Resolve the conflicts to finish syncing.' })
    } catch (error) {
      setFeedback({ kind: 'error', message: getFirebaseErrorMessage(error) })
    } finally {
      setAction(null)
    }
  }

  async function signOut() {
    setAction('signout')
    setFeedback({ kind: 'status', message: 'Signing out…' })
    try {
      await firebase.signOut()
      setPassword('')
      setFeedback({ kind: 'success', message: 'Signed out.' })
    } catch (error) {
      setFeedback({ kind: 'error', message: getFirebaseErrorMessage(error) })
    } finally {
      setAction(null)
    }
  }

  return (
    <section className="settings-section firebase-settings" aria-labelledby="firebase-heading">
      <h2 id="firebase-heading">Firebase Sync</h2>
      <label className="firebase-label" htmlFor="firebase-config">Firebase config (paste from Firebase Console)</label>
      <textarea
        id="firebase-config"
        className="firebase-config-input"
        value={firebase.configText}
        onChange={(event) => {
          firebase.editConfig(event.target.value)
          setFeedback(null)
        }}
        rows={6}
        spellCheck={false}
        placeholder={'{\n  "apiKey": "...",\n  "authDomain": "...",\n  "projectId": "...",\n  "appId": "..."\n}'}
      />
      {firebase.configError && !feedback && (
        <p className="firebase-feedback error" role="alert">{firebase.configError}</p>
      )}

      {firebase.user ? (
        <div className="firebase-account">
          <p>Signed in as <strong>{firebase.user.email ?? firebase.user.uid}</strong></p>
          {lastSync?.lastSyncAt && (
            <p className="firebase-status">Last synced {new Date(lastSync.lastSyncAt).toLocaleString()}</p>
          )}
          <div className="firebase-actions">
            <button
              type="button"
              className="save-settings"
              disabled={!firebase.configurationSaved || action !== null || firebase.busy}
              onClick={() => void syncNow()}
            >
              {action === 'sync' || firebase.busy ? 'Syncing…' : 'Sync now'}
            </button>
            <button
              type="button"
              className="quiet"
              disabled={action !== null || firebase.busy}
              onClick={() => void signOut()}
            >
              {action === 'signout' ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </div>
      ) : (
        <form
          className="firebase-auth"
          onSubmit={(event) => {
            event.preventDefault()
            void connect()
          }}
        >
          <label className="firebase-label" htmlFor="firebase-email">Firebase account email</label>
          <input
            id="firebase-email"
            className="firebase-auth-input"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => {
              setEmail(event.target.value)
              firebase.clearStatus()
              setFeedback(null)
            }}
          />
          <label className="firebase-label" htmlFor="firebase-password">Password</label>
          <input
            id="firebase-password"
            className="firebase-auth-input"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => {
              setPassword(event.target.value)
              firebase.clearStatus()
              setFeedback(null)
            }}
          />
          <div className="firebase-actions">
            <button
              type="submit"
              className="save-settings"
              disabled={!firebase.configText.trim() || !email.trim() || !password || action !== null}
            >
              {action === 'connect' ? 'Connecting…' : 'Save'}
            </button>
          </div>
        </form>
      )}
      {feedback ? (
        <p className={`firebase-feedback ${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>
          {feedback.message}
        </p>
      ) : firebase.status && (
        <p className="firebase-status" role="status">{firebase.status}</p>
      )}
    </section>
  )
}
