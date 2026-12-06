import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Capacitor } from '@capacitor/core'
import {
  db,
  getOrCreateSyncState,
  getSyncSnapshot,
  saveSyncedSnapshot,
  updateSyncState,
  type SyncState,
} from './db'
import { mergeSnapshots, resolveSyncConflicts, type SyncMerge } from './syncMerge'
import {
  emptySyncSnapshot,
  isTailscaleAddress,
  parseSyncInvitation,
  parseSyncRequest,
  parseSyncResponse,
  type SyncRequest,
  type SyncResponse,
} from './syncProtocol'
import {
  addSyncRequestListener,
  isSyncAvailable,
  respondSyncRequest,
  sendSyncRequest,
  startSyncListener,
  stopSyncListener,
  type SyncRequestEvent,
} from './syncTransport'

type PendingIncomingSync = {
  event: SyncRequestEvent
  request: SyncRequest
  merge: SyncMerge
}

function getDeviceName(): string {
  return Capacitor.getPlatform() === 'android' ? 'Pocket Android' : 'Pocket Linux'
}

function makeSyncResponse(
  state: SyncState,
  snapshot: SyncResponse['snapshot']
): SyncResponse {
  return {
    type: 'pocket-sync-response',
    version: 1,
    deviceId: state.deviceId,
    deviceName: state.deviceName,
    snapshot,
  }
}

export function useSyncManager() {
  const state = useLiveQuery(() => db.syncState.get('primary'), [])
  const [status, setStatus] = useState(() =>
    isSyncAvailable() ? '' : 'Device sync is available only in the native Android and Linux apps.'
  )
  const [busy, setBusy] = useState(false)
  const [pendingIncoming, setPendingIncoming] = useState<PendingIncomingSync | null>(null)
  const [listenerReady, setListenerReady] = useState(false)
  const stateRef = useRef<SyncState | undefined>(state)
  const pendingRef = useRef<PendingIncomingSync | null>(null)
  const busyRef = useRef(false)

  function setSyncBusy(value: boolean) {
    busyRef.current = value
    setBusy(value)
  }

  async function sendErrorResponse(requestId: string, error: unknown) {
    const message = error instanceof Error ? error.message : 'Sync request failed.'
    try {
      await respondSyncRequest(requestId, JSON.stringify({ error: message }))
    } catch (responseError) {
      console.error('Unable to return a sync error response', responseError)
    }
  }

  async function saveIncomingSync(
    event: SyncRequestEvent,
    request: SyncRequest,
    snapshot: SyncResponse['snapshot']
  ) {
    await saveSyncedSnapshot(snapshot)
    await updateSyncState({
      peerDeviceId: request.deviceId,
      peerName: request.deviceName,
      peerAddress: event.remoteAddress,
    })
    const savedState = await db.syncState.get('primary')
    if (!savedState) throw new Error('Sync state disappeared while saving.')
    await respondSyncRequest(event.requestId, JSON.stringify(makeSyncResponse(savedState, snapshot)))
    setStatus(`Synced with ${request.deviceName}.`)
  }

  async function handleIncoming(event: SyncRequestEvent) {
    if (busyRef.current) {
      await sendErrorResponse(event.requestId, new Error('This device is already syncing. Try again shortly.'))
      return
    }

    setSyncBusy(true)
    try {
      if (!isTailscaleAddress(event.remoteAddress)) {
        throw new Error('The peer connection did not come from a Tailscale address.')
      }
      const request = parseSyncRequest(event.payload)
      const currentState = stateRef.current
      if (!currentState?.pairSecret) throw new Error('Pair this device before syncing.')
      if (currentState.peerDeviceId && currentState.peerDeviceId !== request.deviceId) {
        throw new Error('This device is already paired with a different peer.')
      }

      const [localSnapshot, latestBase] = await Promise.all([
        getSyncSnapshot(),
        Promise.resolve(request.baseline ?? currentState.baseline ?? emptySyncSnapshot()),
      ])
      const merge = mergeSnapshots(latestBase, localSnapshot, request.snapshot)
      if (merge.conflicts.length) {
        const pending = { event, request, merge }
        pendingRef.current = pending
        setPendingIncoming(pending)
        setStatus('Resolve the conflicts to finish syncing.')
        return
      }

      await saveIncomingSync(event, request, merge.snapshot)
    } catch (error) {
      console.error('Unable to process incoming sync request', error)
      setStatus(error instanceof Error ? error.message : 'Unable to process sync request.')
      await sendErrorResponse(event.requestId, error)
    } finally {
      if (!pendingRef.current || pendingRef.current.event.requestId !== event.requestId) {
        setSyncBusy(false)
      }
    }
  }

  const handleIncomingEvent = useEffectEvent(handleIncoming)

  useEffect(() => {
    stateRef.current = state
  }, [state])

  useEffect(() => {
    pendingRef.current = pendingIncoming
  }, [pendingIncoming])

  useEffect(() => {
    if (!isSyncAvailable()) return

    let active = true
    let listener: Awaited<ReturnType<typeof addSyncRequestListener>> | undefined
    void (async () => {
      try {
        listener = await addSyncRequestListener((event) => {
          void handleIncomingEvent(event)
        })
        if (!active) {
          await listener.remove()
          return
        }
        setListenerReady(true)
        setStatus('Sync transport is ready.')
      } catch (error) {
        console.error('Unable to start sync listener', error)
        setStatus(error instanceof Error ? error.message : 'Unable to start sync listener.')
      }
    })()

    return () => {
      active = false
      setListenerReady(false)
      if (listener) void listener.remove()
      void stopSyncListener().catch((error: unknown) => {
        console.error('Unable to stop sync listener', error)
      })
    }
  }, [])

  useEffect(() => {
    if (state !== undefined) return
    void getOrCreateSyncState(getDeviceName()).catch((error: unknown) => {
      console.error('Unable to initialize sync state', error)
      setStatus(error instanceof Error ? error.message : 'Unable to initialize sync.')
    })
  }, [state])

  const pairSecret = state?.pairSecret
  useEffect(() => {
    if (!pairSecret || !listenerReady) return
    void startSyncListener(pairSecret).catch((error: unknown) => {
      console.error('Unable to update sync listener pairing secret', error)
      setStatus(error instanceof Error ? error.message : 'Unable to update sync listener.')
    })
  }, [pairSecret, listenerReady])

  async function createInvitation(): Promise<string> {
    const currentState = stateRef.current
    if (!currentState) throw new Error('Sync is still initializing.')
    const secret = crypto.randomUUID() + crypto.randomUUID()
    const addresses = await startSyncListener(secret)
    if (!addresses.length) {
      throw new Error('No Tailscale IPv4 address was found. Open Tailscale and try again.')
    }

    const address = addresses[0]
    await updateSyncState({
      pairSecret: secret,
      peerDeviceId: null,
      peerName: null,
      peerAddress: null,
      baseline: null,
      lastSyncAt: null,
    })
    return JSON.stringify({
      type: 'pocket-sync-invitation',
      version: 1,
      deviceId: currentState.deviceId,
      deviceName: currentState.deviceName,
      address,
      secret,
    })
  }

  async function pairWithInvitation(payload: string): Promise<void> {
    const invitation = parseSyncInvitation(payload)
    await startSyncListener(invitation.secret)
    await updateSyncState({
      pairSecret: invitation.secret,
      peerDeviceId: invitation.deviceId,
      peerName: invitation.deviceName,
      peerAddress: invitation.address,
      baseline: null,
      lastSyncAt: null,
    })
    setStatus(`Paired with ${invitation.deviceName}.`)
  }

  async function syncNow(): Promise<void> {
    const currentState = stateRef.current
    if (!currentState?.pairSecret || !currentState.peerAddress || !currentState.peerDeviceId) {
      throw new Error('Pair with another device before syncing.')
    }
    if (busyRef.current) throw new Error('A sync is already in progress.')

    setSyncBusy(true)
    setStatus(`Syncing with ${currentState.peerName ?? 'peer'}…`)
    try {
      await startSyncListener(currentState.pairSecret)
      const snapshot = await getSyncSnapshot()
      const request: SyncRequest = {
        type: 'pocket-sync-request',
        version: 1,
        deviceId: currentState.deviceId,
        deviceName: currentState.deviceName,
        baseline: currentState.baseline,
        snapshot,
      }
      const response = parseSyncResponse(
        await sendSyncRequest(currentState.peerAddress, currentState.pairSecret, JSON.stringify(request))
      )
      if (response.deviceId !== currentState.peerDeviceId) {
        throw new Error('The response came from a device other than the paired peer.')
      }
      await saveSyncedSnapshot(response.snapshot)
      await updateSyncState({
        peerName: response.deviceName,
        lastSyncAt: Date.now(),
      })
      setStatus(`Synced with ${response.deviceName}.`)
    } catch (error) {
      console.error('Unable to sync with peer', error)
      setStatus(error instanceof Error ? error.message : 'Unable to sync with peer.')
      throw error
    } finally {
      setSyncBusy(false)
    }
  }

  async function resolveIncoming(choices: Record<string, 'local' | 'remote'>): Promise<void> {
    const pending = pendingRef.current
    if (!pending) return
    try {
      const snapshot = resolveSyncConflicts(pending.merge, choices)
      await saveIncomingSync(pending.event, pending.request, snapshot)
      pendingRef.current = null
      setPendingIncoming(null)
    } catch (error) {
      console.error('Unable to resolve sync conflicts', error)
      setStatus(error instanceof Error ? error.message : 'Unable to resolve sync conflicts.')
      throw error
    } finally {
      setSyncBusy(false)
    }
  }

  async function cancelIncoming(): Promise<void> {
    const pending = pendingRef.current
    if (!pending) return
    pendingRef.current = null
    setPendingIncoming(null)
    setSyncBusy(false)
    await sendErrorResponse(pending.event.requestId, new Error('Sync cancelled because conflicts were not resolved.'))
    setStatus('Sync cancelled.')
  }

  async function forgetPair(): Promise<void> {
    const currentState = stateRef.current
    if (!currentState) return
    await stopSyncListener()
    await updateSyncState({
      pairSecret: null,
      peerDeviceId: null,
      peerName: null,
      peerAddress: null,
      baseline: null,
      lastSyncAt: null,
    })
    setStatus('Device pairing removed.')
  }

  return {
    state,
    status,
    busy,
    listenerReady,
    pendingIncoming,
    createInvitation,
    pairWithInvitation,
    syncNow,
    resolveIncoming,
    cancelIncoming,
    forgetPair,
  }
}

export type SyncManager = ReturnType<typeof useSyncManager>
