import type { FirebaseSyncIndicatorState } from '../utils/useFirebaseSync'

const labels: Record<FirebaseSyncIndicatorState, string> = {
  unconfigured: 'Firebase is not configured',
  'signed-out': 'Not signed in to Firebase',
  offline: 'Offline; changes will sync when internet returns',
  waiting: 'Waiting for first Firebase sync',
  syncing: 'Syncing with Firebase',
  synced: 'Synced with Firebase',
  conflict: 'Firebase sync needs conflict resolution',
  error: 'Firebase sync failed',
}

export default function FirebaseSyncIndicator({ state }: { state: FirebaseSyncIndicatorState }) {
  return (
    <span className={`firebase-sync-indicator ${state}`} role="img" aria-label={labels[state]} title={labels[state]}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M7.2 18h9.2a4.1 4.1 0 0 0 .4-8.2A5.8 5.8 0 0 0 5 10.1 3.9 3.9 0 0 0 7.2 18Z" />
        {state === 'synced' && <path d="m9 14 2 2 4-4" />}
        {(state === 'offline' || state === 'signed-out') && <path d="m5 5 14 14" />}
        {(state === 'error' || state === 'conflict' || state === 'unconfigured') && (
          <path d="M12 10v3m0 2h.01" />
        )}
      </svg>
      {state === 'syncing' && <span className="firebase-sync-spinner" />}
    </span>
  )
}
