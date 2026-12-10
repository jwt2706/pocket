import Dexie, { type Table } from 'dexie'
import { preserveConcurrentLocalChanges, type SyncSnapshot } from './syncMerge'

// 0 none, 1 low, 2 medium, 3 high.
// Export maps this to iCalendar PRIORITY: high = 1, medium = 5, low = 9, none = 0.
export type Priority = 0 | 1 | 2 | 3

export const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 0, label: 'None' },
  { value: 1, label: 'Low' },
  { value: 2, label: 'Medium' },
  { value: 3, label: 'High' },
]

// One kind of thing: a note that can also be a task.
export interface Item {
  uid: string
  title: string
  body: string // Markdown
  isTask: boolean // true = has a checkbox
  listId: string | null // which list it lives in
  parentId: string | null
  progress: number
  progressFromSubtasks: boolean
  // Deadline in local "floating" time, like iCalendar DUE without a time zone:
  // 'YYYY-MM-DD' for a date, 'YYYY-MM-DDTHH:MM' for a date with a time.
  due: string | null
  priority: Priority
  manualOrder: number
  doneAt: number | null
  createdAt: number
  updatedAt: number
  deletedAt: number | null // soft delete
}

export function compareItemsByDueAndPriority(a: Item, b: Item): number {
  if (a.isTask !== b.isTask) return a.isTask ? -1 : 1
  if (!a.isTask) return a.createdAt - b.createdAt
  return (
    (a.due ?? '9999-99-99').localeCompare(b.due ?? '9999-99-99') ||
    b.priority - a.priority ||
    a.createdAt - b.createdAt
  )
}

export function compareItemsByManualOrder(a: Item, b: Item): number {
  if (a.isTask !== b.isTask) return a.isTask ? -1 : 1
  if (!a.isTask) return a.createdAt - b.createdAt
  return a.manualOrder - b.manualOrder || a.createdAt - b.createdAt
}

export interface List {
  uid: string
  name: string
  archivedAt: number | null
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface FirebaseSyncState {
  id: string
  baseline: SyncSnapshot | null
  lastSyncAt: number | null
}

class AppDB extends Dexie {
  items!: Table<Item, string>
  lists!: Table<List, string>
  firebaseSyncState!: Table<FirebaseSyncState, string>
  constructor() {
    super('pocket')
    this.version(1).stores({ items: 'uid, updatedAt, deletedAt' })
    this.version(2).stores({
      items: 'uid, updatedAt, deletedAt, listId',
      lists: 'uid, updatedAt, deletedAt',
    })
    // v3: deadlines and priority. Fill in defaults for items saved before they existed.
    this.version(3)
      .stores({
        items: 'uid, updatedAt, deletedAt, listId',
        lists: 'uid, updatedAt, deletedAt',
      })
      .upgrade((tx) =>
        tx
          .table('items')
          .toCollection()
          .modify((i) => {
            i.due ??= null
            i.priority ??= 0
          })
      )
    this.version(4)
      .stores({
        items: 'uid, updatedAt, deletedAt, listId',
        lists: 'uid, updatedAt, deletedAt',
      })
      .upgrade((tx) =>
        tx
          .table('lists')
          .toCollection()
          .modify((project) => {
            project.archivedAt ??= null
          })
      )
    this.version(5)
      .stores({
        items: 'uid, updatedAt, deletedAt, listId, parentId',
        lists: 'uid, updatedAt, deletedAt',
      })
      .upgrade((tx) =>
        tx
          .table('items')
          .toCollection()
          .modify((item) => {
            item.parentId ??= null
          })
      )
    this.version(6)
      .stores({
        items: 'uid, updatedAt, deletedAt, listId, parentId',
        lists: 'uid, updatedAt, deletedAt',
      })
      .upgrade((tx) =>
        tx
          .table('items')
          .toCollection()
          .modify((item) => {
            item.progress ??= 0
            item.progressFromSubtasks ??= false
          })
      )
    this.version(7)
      .stores({
        items: 'uid, updatedAt, deletedAt, listId, parentId, manualOrder',
        lists: 'uid, updatedAt, deletedAt',
      })
      .upgrade(async (tx) => {
        const table = tx.table('items')
        const items = await table.toArray()
        const tasks = items
          .filter((item) => item.isTask && !item.parentId)
          .sort(compareItemsByDueAndPriority)
        const orderByUid = new Map(tasks.map((item, index) => [item.uid, index]))
        await table.toCollection().modify((item) => {
          item.manualOrder = orderByUid.get(item.uid) ?? 0
        })
      })
    this.version(8).stores({
      items: 'uid, updatedAt, deletedAt, listId, parentId, manualOrder',
      lists: 'uid, updatedAt, deletedAt',
      syncState: 'id',
    })
    this.version(9).stores({
      items: 'uid, updatedAt, deletedAt, listId, parentId, manualOrder',
      lists: 'uid, updatedAt, deletedAt',
      firebaseSyncState: 'id',
    })
  }
}

export const db = new AppDB()

export async function getSyncSnapshot(): Promise<SyncSnapshot> {
  const [items, lists] = await Promise.all([db.items.toArray(), db.lists.toArray()])
  return {
    items: items.sort((a, b) => a.uid.localeCompare(b.uid)),
    lists: lists.sort((a, b) => a.uid.localeCompare(b.uid)),
  }
}

export async function getFirebaseSyncState(userId: string): Promise<FirebaseSyncState | undefined> {
  return db.firebaseSyncState.get(userId)
}

function recordsEqual<T extends Item | List>(a: T[], b: T[]): boolean {
  if (a.length !== b.length) return false
  const byUid = new Map(b.map((record) => [record.uid, record]))
  return a.every((record) => {
    const other = byUid.get(record.uid)
    if (!other) return false
    const fields = (value: T) =>
      JSON.stringify(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
    return fields(record) === fields(other)
  })
}

export async function saveFirebaseSnapshot(
  userId: string,
  snapshot: SyncSnapshot,
  syncedAt = Date.now(),
  localAtStart: SyncSnapshot = snapshot
): Promise<void> {
  await db.transaction('rw', db.items, db.lists, db.firebaseSyncState, async () => {
    const [currentItems, currentLists] = await Promise.all([db.items.toArray(), db.lists.toArray()])
    const localNow = { items: currentItems, lists: currentLists }
    const localToSave = preserveConcurrentLocalChanges(snapshot, localAtStart, localNow)
    if (!recordsEqual(currentItems, localToSave.items)) {
      await db.items.clear()
      if (localToSave.items.length) await db.items.bulkPut(localToSave.items)
    }
    if (!recordsEqual(currentLists, localToSave.lists)) {
      await db.lists.clear()
      if (localToSave.lists.length) await db.lists.bulkPut(localToSave.lists)
    }
    await db.firebaseSyncState.put({
      id: userId,
      baseline: snapshot,
      lastSyncAt: syncedAt,
    })
  })
}

// Quick-add default lives in one place so usability tests can change it
export const DEFAULT_IS_TASK = true

async function nextTaskManualOrder(): Promise<number> {
  const tasks = await db.items
    .filter((item) => item.isTask && !item.parentId && !item.deletedAt)
    .toArray()
  return tasks.reduce((max, item) => Math.max(max, item.manualOrder), -1) + 1
}

export async function addItem(
  raw: string,
  asTask: boolean,
  listId: string | null,
  details: { body?: string; due?: string | null; priority?: Priority } = {}
) {
  let title = raw.trim()
  let isTask = asTask
  if (/^note:/i.test(title)) {
    isTask = false
    title = title.replace(/^note:\s*/i, '')
  }
  if (!title) return
  const t = Date.now()
  await db.transaction('rw', db.items, async () => {
    const manualOrder = isTask ? await nextTaskManualOrder() : 0
    await db.items.add({
      uid: crypto.randomUUID(),
      title,
      body: details.body?.trim() ?? '',
      isTask,
      listId,
      parentId: null,
      progress: 0,
      progressFromSubtasks: false,
      due: isTask ? (details.due ?? null) : null,
      priority: isTask ? (details.priority ?? 0) : 0,
      manualOrder,
      doneAt: null,
      createdAt: t,
      updatedAt: t,
      deletedAt: null,
    })
  })
}

export async function addSubtask(parentId: string, listId: string | null, raw: string) {
  const title = raw.trim()
  if (!title) return
  const t = Date.now()
  await db.items.add({
    uid: crypto.randomUUID(),
    title,
    body: '',
    isTask: true,
    listId,
    parentId,
    progress: 0,
    progressFromSubtasks: false,
    due: null,
    priority: 0,
    manualOrder: 0,
    doneAt: null,
    createdAt: t,
    updatedAt: t,
    deletedAt: null,
  })
}

export async function saveTaskOrder(taskUids: string[]) {
  const updatedAt = Date.now()
  await db.transaction('rw', db.items, async () => {
    await Promise.all(
      taskUids.map((uid, manualOrder) =>
        db.items.update(uid, { manualOrder, updatedAt })
      )
    )
  })
}

export async function patch(uid: string, changes: Partial<Item>) {
  const updatedAt = Date.now()
  if (!('listId' in changes) && changes.isTask !== false) {
    return db.items.update(uid, { ...changes, updatedAt })
  }

  await db.transaction('rw', db.items, async () => {
    await db.items.update(uid, { ...changes, updatedAt })
    const childChanges: Partial<Item> = { updatedAt }
    if ('listId' in changes) childChanges.listId = changes.listId
    if (changes.isTask === false) childChanges.parentId = null
    await db.items.where('parentId').equals(uid).modify(childChanges)
  })
}

export async function deleteItem(uid: string): Promise<string[]> {
  const t = Date.now()
  const children = await db.items.where('parentId').equals(uid).toArray()
  await db.transaction('rw', db.items, async () => {
    await db.items.where('parentId').equals(uid).modify({ parentId: null, updatedAt: t })
    await db.items.update(uid, { deletedAt: t, updatedAt: t })
  })
  return children.map((child) => child.uid)
}

export async function addList(name: string) {
  const n = name.trim()
  if (!n) return null
  const t = Date.now()
  const uid = crypto.randomUUID()
  await db.lists.add({ uid, name: n, archivedAt: null, createdAt: t, updatedAt: t, deletedAt: null })
  return uid
}

export async function archiveList(uid: string, archived: boolean, archiveItems = false) {
  const t = Date.now()
  await db.transaction('rw', db.items, db.lists, async () => {
    if (archived && archiveItems) {
      await db.items
        .where('listId')
        .equals(uid)
        .and((item) => !item.deletedAt)
        .modify((item) => {
          item.doneAt ??= t
          item.updatedAt = t
        })
    }
    await db.lists.update(uid, { archivedAt: archived ? t : null, updatedAt: t })
  })
}

export async function removeList(uid: string, deleteItems = false) {
  const t = Date.now()
  await db.transaction('rw', db.items, db.lists, async () => {
    if (deleteItems) {
      await db.items.where('listId').equals(uid).modify({ deletedAt: t, updatedAt: t })
    } else {
      await db.items.where('listId').equals(uid).modify({ listId: null, updatedAt: t })
    }
    await db.lists.update(uid, { deletedAt: t, updatedAt: t })
  })
}