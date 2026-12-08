import { useState } from 'react'
import type { SyncConflict } from '../utils/syncMerge'
import type { FirebaseSyncManager } from '../utils/useFirebaseSync'

function formatValue(conflict: SyncConflict, value: unknown): string {
  if (conflict.field === '$record') {
    if (!value) return 'Deleted'
    if (typeof value === 'object' && value !== null) {
      const record = value as Record<string, unknown>
      const label = typeof record.title === 'string' ? record.title : record.name
      return `${typeof label === 'string' ? label : conflict.uid}${record.deletedAt ? ' (deleted)' : ''}`
    }
  }
  if (value === undefined || value === null) return 'Empty'
  if (typeof value === 'string') return value.length > 240 ? `${value.slice(0, 237)}…` : value
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function SyncConflictDialog({ pending, firebase }: {
  pending: NonNullable<FirebaseSyncManager['pending']>
  firebase: FirebaseSyncManager
}) {
  const [choices, setChoices] = useState<Record<string, 'local' | 'remote'>>({})
  const [resolving, setResolving] = useState(false)
  const [error, setError] = useState('')
  const complete = pending.merge.conflicts.every((conflict) => choices[conflict.key])

  async function resolve() {
    setResolving(true)
    setError('')
    try {
      await firebase.resolveConflicts(choices)
    } catch (resolveError) {
      setError(resolveError instanceof Error ? resolveError.message : 'Unable to apply conflict choices.')
    } finally {
      setResolving(false)
    }
  }

  return (
    <div className="firebase-conflict-scrim">
      <section className="firebase-conflict-dialog" role="dialog" aria-modal="true" aria-labelledby="firebase-conflict-title">
        <h2 id="firebase-conflict-title">Resolve Firebase conflicts</h2>
        <p>
          This device and the Firebase copy changed the same information. Choose which value to keep for each conflict.
        </p>
        {error && <p className="firebase-status" role="alert">{error}</p>}
        <div className="firebase-conflict-list">
          {pending.merge.conflicts.map((conflict) => (
            <fieldset className="firebase-conflict" key={conflict.key}>
              <legend>{conflict.field === '$record' ? 'Delete versus edit' : `${conflict.entity}: ${conflict.field}`}</legend>
              <label>
                <input
                  type="radio"
                  name={conflict.key}
                  checked={choices[conflict.key] === 'local'}
                  onChange={() => setChoices((current) => ({ ...current, [conflict.key]: 'local' }))}
                />
                <span>
                  <strong>This device</strong>
                  <code>{formatValue(conflict, conflict.localValue)}</code>
                </span>
              </label>
              <label>
                <input
                  type="radio"
                  name={conflict.key}
                  checked={choices[conflict.key] === 'remote'}
                  onChange={() => setChoices((current) => ({ ...current, [conflict.key]: 'remote' }))}
                />
                <span>
                  <strong>Firebase cloud</strong>
                  <code>{formatValue(conflict, conflict.remoteValue)}</code>
                </span>
              </label>
            </fieldset>
          ))}
        </div>
        <div className="firebase-conflict-actions">
          <button type="button" disabled={resolving} onClick={firebase.cancelConflicts}>
            Cancel sync
          </button>
          <button type="button" className="primary" disabled={!complete || resolving} onClick={() => void resolve()}>
            {resolving ? 'Applying…' : 'Apply choices'}
          </button>
        </div>
      </section>
    </div>
  )
}

export default function SyncConflictPrompt({ firebase }: { firebase: FirebaseSyncManager }) {
  const pending = firebase.pending
  if (!pending) return null
  return <SyncConflictDialog key={pending.userId} pending={pending} firebase={firebase} />
}
