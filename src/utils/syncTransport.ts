import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

export type SyncRequestEvent = {
  requestId: string
  remoteAddress: string
  payload: string
}

type SyncTransportPlugin = {
  startListener(options: { secret: string }): Promise<{ addresses: string[] }>
  stopListener(): Promise<void>
  sendRequest(options: { address: string; secret: string; payload: string }): Promise<{ response: string }>
  respond(options: { requestId: string; response: string }): Promise<void>
  addListener(
    eventName: 'syncRequest',
    listener: (event: SyncRequestEvent) => void
  ): Promise<PluginListenerHandle>
}

const androidTransport = registerPlugin<SyncTransportPlugin>('SyncTransport')

function isAndroid(): boolean {
  return Capacitor.getPlatform() === 'android'
}

export function isSyncAvailable(): boolean {
  return isAndroid() || isTauri()
}

function assertNativeTransport(): void {
  if (!isSyncAvailable()) {
    throw new Error('Device sync is available only in the native Android and Linux apps.')
  }
}

export async function startSyncListener(secret: string): Promise<string[]> {
  assertNativeTransport()
  if (isAndroid()) return (await androidTransport.startListener({ secret })).addresses
  return invoke<string[]>('start_sync_listener', { secret })
}

export async function stopSyncListener(): Promise<void> {
  assertNativeTransport()
  if (isAndroid()) return androidTransport.stopListener()
  await invoke('stop_sync_listener')
}

export async function sendSyncRequest(address: string, secret: string, payload: string): Promise<string> {
  assertNativeTransport()
  if (isAndroid()) {
    return (await androidTransport.sendRequest({ address, secret, payload })).response
  }
  return invoke<string>('send_sync_request', { address, secret, payload })
}

export async function respondSyncRequest(requestId: string, response: string): Promise<void> {
  assertNativeTransport()
  if (isAndroid()) return androidTransport.respond({ requestId, response })
  await invoke('respond_sync_request', { requestId, response })
}

export async function addSyncRequestListener(
  callback: (event: SyncRequestEvent) => void
): Promise<PluginListenerHandle> {
  assertNativeTransport()
  if (isAndroid()) return androidTransport.addListener('syncRequest', callback)

  const unlisten = await listen<SyncRequestEvent>('sync-request', (event) => callback(event.payload))
  return { remove: async () => unlisten() }
}
