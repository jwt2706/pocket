import type { Item, List } from './db'
import type { SyncSnapshot } from './syncMerge'

export type SyncInvitation = {
  type: 'pocket-sync-invitation'
  version: 1
  deviceId: string
  deviceName: string
  address: string
  secret: string
}

export type SyncRequest = {
  type: 'pocket-sync-request'
  version: 1
  deviceId: string
  deviceName: string
  baseline: SyncSnapshot | null
  snapshot: SyncSnapshot
}

export type SyncResponse = {
  type: 'pocket-sync-response'
  version: 1
  deviceId: string
  deviceName: string
  snapshot: SyncSnapshot
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value))
}

function isItem(value: unknown): value is Item {
  if (!isRecord(value)) return false
  return (
    typeof value.uid === 'string' &&
    value.uid.length > 0 &&
    typeof value.title === 'string' &&
    typeof value.body === 'string' &&
    typeof value.isTask === 'boolean' &&
    isNullableString(value.listId) &&
    isNullableString(value.parentId) &&
    typeof value.progress === 'number' &&
    Number.isFinite(value.progress) &&
    typeof value.progressFromSubtasks === 'boolean' &&
    isNullableString(value.due) &&
    typeof value.priority === 'number' &&
    Number.isInteger(value.priority) &&
    value.priority >= 0 &&
    value.priority <= 3 &&
    typeof value.manualOrder === 'number' &&
    Number.isFinite(value.manualOrder) &&
    isNullableNumber(value.doneAt) &&
    typeof value.createdAt === 'number' &&
    Number.isFinite(value.createdAt) &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt) &&
    isNullableNumber(value.deletedAt)
  )
}

function isList(value: unknown): value is List {
  if (!isRecord(value)) return false
  return (
    typeof value.uid === 'string' &&
    value.uid.length > 0 &&
    typeof value.name === 'string' &&
    isNullableNumber(value.archivedAt) &&
    typeof value.createdAt === 'number' &&
    Number.isFinite(value.createdAt) &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt) &&
    isNullableNumber(value.deletedAt)
  )
}

export function isSyncSnapshot(value: unknown): value is SyncSnapshot {
  return (
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.every(isItem) &&
    Array.isArray(value.lists) &&
    value.lists.every(isList) &&
    new Set(value.items.map((item) => item.uid)).size === value.items.length &&
    new Set(value.lists.map((list) => list.uid)).size === value.lists.length
  )
}

export function parseSyncInvitation(payload: string): SyncInvitation {
  const value: unknown = JSON.parse(payload)
  if (
    !isRecord(value) ||
    value.type !== 'pocket-sync-invitation' ||
    value.version !== 1 ||
    typeof value.deviceId !== 'string' ||
    !value.deviceId ||
    typeof value.deviceName !== 'string' ||
    !value.deviceName ||
    typeof value.address !== 'string' ||
    !isTailscaleAddress(value.address) ||
    typeof value.secret !== 'string' ||
    value.secret.length < 20
  ) {
    throw new Error('This is not a valid Pocket sync invitation.')
  }
  return value as SyncInvitation
}

export function parseSyncRequest(payload: string): SyncRequest {
  const value: unknown = JSON.parse(payload)
  if (
    !isRecord(value) ||
    value.type !== 'pocket-sync-request' ||
    value.version !== 1 ||
    typeof value.deviceId !== 'string' ||
    !value.deviceId ||
    typeof value.deviceName !== 'string' ||
    !value.deviceName ||
    !(value.baseline === null || isSyncSnapshot(value.baseline)) ||
    !isSyncSnapshot(value.snapshot)
  ) {
    throw new Error('The peer sent an invalid sync request.')
  }
  return value as SyncRequest
}

export function parseSyncResponse(payload: string): SyncResponse {
  const value: unknown = JSON.parse(payload)
  if (isRecord(value) && typeof value.error === 'string') throw new Error(value.error)
  if (
    !isRecord(value) ||
    value.type !== 'pocket-sync-response' ||
    value.version !== 1 ||
    typeof value.deviceId !== 'string' ||
    !value.deviceId ||
    typeof value.deviceName !== 'string' ||
    !value.deviceName ||
    !isSyncSnapshot(value.snapshot)
  ) {
    throw new Error('The peer returned an invalid sync response.')
  }
  return value as SyncResponse
}

export function isTailscaleAddress(value: string): boolean {
  const parts = value.split('.')
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false
  const [first, second, third, fourth] = parts.map(Number)
  return first === 100 && second >= 64 && second <= 127 && [second, third, fourth].every((part) => part <= 255)
}

export function emptySyncSnapshot(): SyncSnapshot {
  return { items: [], lists: [] }
}
