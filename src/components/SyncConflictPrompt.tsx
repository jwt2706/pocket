import { useState } from 'react'
import type { SyncManager } from '../utils/useSyncManager'
import type { SyncConflict } from '../utils/syncMerge'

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

function SyncConflictDialog({
  pending,
  sync,
}: {
  pending: NonNullable<SyncManager['pendingIncoming']>
  sync: SyncManager
}) {
  const [choices, setChoices] = useState<Record<string, 'local' | 'remote'>>({})
  const [resolving, setResolving] = useState(false)
  const [error, setError] = useState('')
  const complete = pending.merge.conflicts.every((conflict) => choices[conflict.key])

  async function resolve() {
    setResolving(true)
    setError('')
    try {
      await sync.resolveIncoming(choices)
    } catch (resolveError) {
      setError(resolveError instanceof Error ? resolveError.message : 'Unable to apply conflict choices.')
    } finally {
      setResolving(false)
    }
  }

  return (
    <div className="sync-conflict-scrim">
      <section className="sync-conflict-dialog" role="dialog" aria-modal="true" aria-labelledby="sync-conflict-title">
        <h2 id="sync-conflict-title">Resolve sync conflicts</h2>
        <p>
          Both devices changed the same information. Choose which value to keep for each conflict with{' '}
          <strong>{pending.request.deviceName}</strong>.
        </p>
        {error && <p className="sync-status" role="alert">{error}</p>}
        <div className="sync-conflict-list">
          {pending.merge.conflicts.map((conflict) => (
            <fieldset className="sync-conflict" key={conflict.key}>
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
                  <strong>{pending.request.deviceName}</strong>
                  <code>{formatValue(conflict, conflict.remoteValue)}</code>
                </span>
              </label>
            </fieldset>
          ))}
        </div>
        <div className="sync-conflict-actions">
          <button type="button" disabled={resolving} onClick={() => void sync.cancelIncoming()}>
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

export default function SyncConflictPrompt({ sync }: { sync: SyncManager }) {
  const pending = sync.pendingIncoming
  if (!pending) return null
  return <SyncConflictDialog key={pending.event.requestId} pending={pending} sync={sync} />
}
