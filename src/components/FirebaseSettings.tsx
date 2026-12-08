import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../utils/db'
import type { FirebaseSyncManager } from '../utils/useFirebaseSync'

export default function FirebaseSettings({ firebase }: { firebase: FirebaseSyncManager }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lastSync = useLiveQuery(
    () => firebase.syncStateId ? db.firebaseSyncState.get(firebase.syncStateId) : undefined,
    [firebase.syncStateId]
  )

  async function runAuth(action: () => Promise<void>) {
    setError('')
    setBusy(true)
    try {
      await action()
      setPassword('')
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Firebase authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  function saveConfig() {
    setError('')
    try {
      firebase.saveConfiguration(firebase.configText)
    } catch (configError) {
      setError(configError instanceof Error ? configError.message : 'Unable to save Firebase config.')
    }
  }

  async function syncNow() {
    setError('')
    setBusy(true)
    try {
      await firebase.syncNow()
    } catch (syncError) {
      setError(syncError instanceof Error ? syncError.message : 'Unable to sync with Firebase.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="settings-section firebase-settings" aria-labelledby="firebase-heading">
      <h2 id="firebase-heading">Firebase Sync</h2>
      <label className="firebase-label" htmlFor="firebase-config">Firebase config (JSON)</label>
      <textarea
        id="firebase-config"
        className="firebase-config-input"
        value={firebase.configText}
        onChange={(event) => firebase.setConfigText(event.target.value)}
        rows={6}
        spellCheck={false}
        placeholder={'{\n  "apiKey": "...",\n  "authDomain": "...",\n  "projectId": "...",\n  "appId": "..."\n}'}
      />
      <button
        type="button"
        className="save-settings"
        disabled={busy || firebase.busy}
        onClick={() => void saveConfig()}
      >
        Save config
      </button>
      {firebase.configError && <p className="firebase-status" role="alert">{firebase.configError}</p>}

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
              disabled={!firebase.configurationSaved || busy || firebase.busy}
              onClick={() => void syncNow()}
            >
              {busy || firebase.busy ? 'Syncing…' : 'Sync now'}
            </button>
            <button
              type="button"
              className="quiet"
              disabled={busy || firebase.busy}
              onClick={() => void runAuth(firebase.signOut)}
            >
              Sign out
            </button>
          </div>
        </div>
      ) : (
        <div className="firebase-auth">
          <label className="firebase-label" htmlFor="firebase-email">Firebase account email</label>
          <input
            id="firebase-email"
            className="firebase-auth-input"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <label className="firebase-label" htmlFor="firebase-password">Password</label>
          <input
            id="firebase-password"
            className="firebase-auth-input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <div className="firebase-actions">
            <button
              type="button"
              className="save-settings"
              disabled={!firebase.configurationSaved || !email.trim() || !password || busy}
              onClick={() => void runAuth(() => firebase.signIn(email.trim(), password))}
            >
              Sign in
            </button>
            <button
              type="button"
              className="quiet"
              disabled={!firebase.configurationSaved || !email.trim() || !password || busy}
              onClick={() => void runAuth(() => firebase.createAccount(email.trim(), password))}
            >
              Create account
            </button>
          </div>
        </div>
      )}
      <p className="firebase-status" role="status">{error || firebase.status}</p>
    </section>
  )
}
