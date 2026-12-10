import type { Item, List } from './db'

export type SyncSnapshot = {
  items: Item[]
  lists: List[]
}

export type SyncConflict = {
  key: string
  entity: 'item' | 'list'
  uid: string
  field: string
  baseValue: unknown
  localValue: unknown
  remoteValue: unknown
}

export type SyncMerge = {
  snapshot: SyncSnapshot
  conflicts: SyncConflict[]
}

type SyncRecord = Item | List

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  return JSON.stringify(a) === JSON.stringify(b)
}

function mergeRecord<T extends SyncRecord>(
  entity: SyncConflict['entity'],
  uid: string,
  base: T | undefined,
  local: T | undefined,
  remote: T | undefined,
  conflicts: SyncConflict[]
): T | undefined {
  if (!local || !remote) {
    if (!base) return local ?? remote
    const remaining = local ?? remote
    if (!remaining) return undefined

    const remainingValues = remaining as unknown as Record<string, unknown>
    const baseValues = base as unknown as Record<string, unknown>
    const changed = Object.keys(remainingValues).some(
      (field) =>
        field !== 'uid' &&
        field !== 'updatedAt' &&
        !sameValue(remainingValues[field], baseValues[field])
    )
    if (!changed) return undefined

    conflicts.push({
      key: `${entity}:${uid}:$record`,
      entity,
      uid,
      field: '$record',
      baseValue: base,
      localValue: local,
      remoteValue: remote,
    })
    return local
  }

  if (!base) {
    if (sameValue(local, remote)) return local
    base = { uid } as T
  } else {
    const baseValues = base as unknown as Record<string, unknown>
    const localValues = local as unknown as Record<string, unknown>
    const remoteValues = remote as unknown as Record<string, unknown>
    const localDeleteChanged = !sameValue(local.deletedAt, base.deletedAt)
    const remoteDeleteChanged = !sameValue(remote.deletedAt, base.deletedAt)
    const localContentChanged = Object.keys(localValues).some(
      (field) =>
        field !== 'uid' &&
        field !== 'updatedAt' &&
        field !== 'deletedAt' &&
        !sameValue(localValues[field], baseValues[field])
    )
    const remoteContentChanged = Object.keys(remoteValues).some(
      (field) =>
        field !== 'uid' &&
        field !== 'updatedAt' &&
        field !== 'deletedAt' &&
        !sameValue(remoteValues[field], baseValues[field])
    )

    if ((localDeleteChanged && remoteContentChanged) || (remoteDeleteChanged && localContentChanged)) {
      conflicts.push({
        key: `${entity}:${uid}:$record`,
        entity,
        uid,
        field: '$record',
        baseValue: base,
        localValue: local,
        remoteValue: remote,
      })
      return local
    }
  }

  const baseValues = base as unknown as Record<string, unknown>
  const localValues = local as unknown as Record<string, unknown>
  const remoteValues = remote as unknown as Record<string, unknown>
  const merged: Record<string, unknown> = { ...baseValues }
  const fields = new Set([
    ...Object.keys(baseValues),
    ...Object.keys(localValues),
    ...Object.keys(remoteValues),
  ])

  for (const field of fields) {
    if (field === 'uid') continue
    if (field === 'updatedAt') {
      merged.updatedAt = Math.max(local.updatedAt, remote.updatedAt)
      continue
    }

    const baseValue = baseValues[field]
    const localValue = localValues[field]
    const remoteValue = remoteValues[field]

    if (sameValue(localValue, remoteValue)) {
      merged[field] = localValue
    } else if (sameValue(localValue, baseValue)) {
      merged[field] = remoteValue
    } else if (sameValue(remoteValue, baseValue)) {
      merged[field] = localValue
    } else {
      conflicts.push({
        key: `${entity}:${uid}:${field}`,
        entity,
        uid,
        field,
        baseValue,
        localValue,
        remoteValue,
      })
      merged[field] = localValue
    }
  }

  return merged as T
}

function mergeCollection<T extends SyncRecord>(
  entity: SyncConflict['entity'],
  baseRecords: T[],
  localRecords: T[],
  remoteRecords: T[],
  conflicts: SyncConflict[]
): T[] {
  const baseByUid = new Map(baseRecords.map((record) => [record.uid, record]))
  const localByUid = new Map(localRecords.map((record) => [record.uid, record]))
  const remoteByUid = new Map(remoteRecords.map((record) => [record.uid, record]))
  const allUids = new Set([...baseByUid.keys(), ...localByUid.keys(), ...remoteByUid.keys()])
  const merged: T[] = []

  for (const uid of allUids) {
    const record = mergeRecord(
      entity,
      uid,
      baseByUid.get(uid),
      localByUid.get(uid),
      remoteByUid.get(uid),
      conflicts
    )
    if (record) merged.push(record)
  }

  return merged
}

export function mergeSnapshots(base: SyncSnapshot, local: SyncSnapshot, remote: SyncSnapshot): SyncMerge {
  const conflicts: SyncConflict[] = []
  return {
    snapshot: {
      items: mergeCollection('item', base.items, local.items, remote.items, conflicts),
      lists: mergeCollection('list', base.lists, local.lists, remote.lists, conflicts),
    },
    conflicts,
  }
}

export function preserveConcurrentLocalChanges(
  synced: SyncSnapshot,
  localAtStart: SyncSnapshot,
  localNow: SyncSnapshot
): SyncSnapshot {
  function preserveRecords<T extends SyncRecord>(syncedRecords: T[], initialRecords: T[], currentRecords: T[]): T[] {
    const initialByUid = new Map(initialRecords.map((record) => [record.uid, record]))
    const currentByUid = new Map(currentRecords.map((record) => [record.uid, record]))
    const result = new Map(syncedRecords.map((record) => [record.uid, record]))

    for (const [uid, initial] of initialByUid) {
      const current = currentByUid.get(uid)
      if (!current) result.delete(uid)
      else if (!sameValue(current, initial)) {
        const merged: Record<string, unknown> = { ...(result.get(uid) ?? current) }
        const initialValues = initial as unknown as Record<string, unknown>
        const currentValues = current as unknown as Record<string, unknown>
        for (const [field, value] of Object.entries(currentValues)) {
          if (field !== 'uid' && field !== 'updatedAt' && !sameValue(value, initialValues[field])) {
            merged[field] = value
          }
        }
        if (typeof merged.updatedAt === 'number') {
          merged.updatedAt = Math.max(merged.updatedAt, current.updatedAt)
        }
        result.set(uid, merged as T)
      }
    }

    for (const [uid, current] of currentByUid) {
      if (!initialByUid.has(uid)) result.set(uid, current)
    }

    return [...result.values()]
  }

  return {
    items: preserveRecords(synced.items, localAtStart.items, localNow.items),
    lists: preserveRecords(synced.lists, localAtStart.lists, localNow.lists),
  }
}

function applyRecordChoice<T extends SyncRecord>(
  records: T[],
  conflict: SyncConflict,
  choice: 'local' | 'remote'
): void {
  const recordIndex = records.findIndex((candidate) => candidate.uid === conflict.uid)
  const value = choice === 'local' ? conflict.localValue : conflict.remoteValue

  if (value === undefined) {
    if (recordIndex >= 0) records.splice(recordIndex, 1)
  } else if (recordIndex >= 0) {
    records[recordIndex] = { ...(value as T) }
  } else {
    records.push({ ...(value as T) })
  }
}

export function resolveSyncConflicts(
  merge: SyncMerge,
  choices: Record<string, 'local' | 'remote'>
): SyncSnapshot {
  const snapshot: SyncSnapshot = {
    items: merge.snapshot.items.map((item) => ({ ...item })),
    lists: merge.snapshot.lists.map((list) => ({ ...list })),
  }

  for (const conflict of merge.conflicts) {
    const choice = choices[conflict.key]
    if (!choice) throw new Error(`Missing resolution for ${conflict.key}`)

    if (conflict.field === '$record') {
      if (conflict.entity === 'item') applyRecordChoice(snapshot.items, conflict, choice)
      else applyRecordChoice(snapshot.lists, conflict, choice)
      continue
    }

    const records = conflict.entity === 'item' ? snapshot.items : snapshot.lists
    const record = records.find((candidate) => candidate.uid === conflict.uid)
    if (!record) throw new Error(`Missing record for ${conflict.key}`)

    const value = choice === 'local' ? conflict.localValue : conflict.remoteValue
    ;(record as unknown as Record<string, unknown>)[conflict.field] = value
  }

  return snapshot
}
