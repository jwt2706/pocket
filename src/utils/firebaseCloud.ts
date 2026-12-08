import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app'
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth'
import {
  collection,
  doc,
  getDocs,
  getFirestore,
  onSnapshot,
  writeBatch,
} from 'firebase/firestore'
import type { Item, List } from './db'
import type { SyncSnapshot } from './syncMerge'
import { firebaseConfigAppName } from './firebaseConfig'

function getFirebaseApp(config: FirebaseOptions) {
  const name = firebaseConfigAppName(config)
  return getApps().some((app) => app.name === name)
    ? getApp(name)
    : initializeApp(config, name)
}

export function observeFirebaseAuth(config: FirebaseOptions, callback: (user: User | null) => void) {
  return onAuthStateChanged(getAuth(getFirebaseApp(config)), callback)
}

export function observeFirebaseChanges(
  config: FirebaseOptions,
  userId: string,
  onChange: () => void,
  onError: (error: unknown) => void
): () => void {
  const firestore = getFirestore(getFirebaseApp(config))
  const stopItems = onSnapshot(collection(firestore, 'users', userId, 'items'), onChange, onError)
  const stopLists = onSnapshot(collection(firestore, 'users', userId, 'lists'), onChange, onError)
  return () => {
    stopItems()
    stopLists()
  }
}

export async function connectFirebaseUser(
  config: FirebaseOptions,
  email: string,
  password: string
): Promise<void> {
  await signInWithEmailAndPassword(getAuth(getFirebaseApp(config)), email, password)
}

export async function signOutFirebaseUser(config: FirebaseOptions) {
  await signOut(getAuth(getFirebaseApp(config)))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value)
}

function isStoredSnapshot(value: unknown): value is SyncSnapshot {
  if (!isRecord(value) || !Array.isArray(value.items) || !Array.isArray(value.lists)) return false
  const itemUids = new Set<string>()
  for (const itemValue of value.items) {
    if (
      !isRecord(itemValue) ||
      typeof itemValue.uid !== 'string' ||
      !itemValue.uid ||
      itemValue.uid.includes('/') ||
      itemUids.has(itemValue.uid) ||
      typeof itemValue.title !== 'string' ||
      typeof itemValue.body !== 'string' ||
      typeof itemValue.isTask !== 'boolean' ||
      !isNullableString(itemValue.listId) ||
      !isNullableString(itemValue.parentId) ||
      !isFiniteNumber(itemValue.progress) ||
      typeof itemValue.progressFromSubtasks !== 'boolean' ||
      !isNullableString(itemValue.due) ||
      typeof itemValue.priority !== 'number' ||
      !Number.isInteger(itemValue.priority) ||
      itemValue.priority < 0 ||
      itemValue.priority > 3 ||
      !isFiniteNumber(itemValue.manualOrder) ||
      !isNullableNumber(itemValue.doneAt) ||
      !isFiniteNumber(itemValue.createdAt) ||
      !isFiniteNumber(itemValue.updatedAt) ||
      !isNullableNumber(itemValue.deletedAt)
    ) return false
    itemUids.add(itemValue.uid)
  }
  const listUids = new Set<string>()
  for (const listValue of value.lists) {
    if (
      !isRecord(listValue) ||
      typeof listValue.uid !== 'string' ||
      !listValue.uid ||
      listValue.uid.includes('/') ||
      listUids.has(listValue.uid) ||
      typeof listValue.name !== 'string' ||
      !isNullableNumber(listValue.archivedAt) ||
      !isFiniteNumber(listValue.createdAt) ||
      !isFiniteNumber(listValue.updatedAt) ||
      !isNullableNumber(listValue.deletedAt)
    ) return false
    listUids.add(listValue.uid)
  }
  return true
}

function sameRecord(a: Item | List, b: Item | List): boolean {
  const canonicalize = (record: Item | List) =>
    JSON.stringify(Object.entries(record).sort(([left], [right]) => left.localeCompare(right)))
  return canonicalize(a) === canonicalize(b)
}

export async function readFirebaseSnapshot(config: FirebaseOptions, userId: string): Promise<SyncSnapshot> {
  const firestore = getFirestore(getFirebaseApp(config))
  const [items, lists] = await Promise.all([
    getDocs(collection(firestore, 'users', userId, 'items')),
    getDocs(collection(firestore, 'users', userId, 'lists')),
  ])
  for (const entry of [...items.docs, ...lists.docs]) {
    if (entry.data().uid !== entry.id) {
      throw new Error('Firebase contains a Pocket record with a mismatched ID. No local data was changed.')
    }
  }
  const snapshot = {
    items: items.docs.map((entry) => entry.data()),
    lists: lists.docs.map((entry) => entry.data()),
  }
  if (!isStoredSnapshot(snapshot)) {
    throw new Error('Firebase contains Pocket data with an invalid format. No local data was changed.')
  }
  return snapshot as SyncSnapshot
}

export async function writeFirebaseSnapshot(
  config: FirebaseOptions,
  userId: string,
  snapshot: SyncSnapshot,
  previous: SyncSnapshot
): Promise<void> {
  const firestore = getFirestore(getFirebaseApp(config))
  const previousItems = new Map(previous.items.map((item) => [item.uid, item]))
  const previousLists = new Map(previous.lists.map((list) => [list.uid, list]))
  const operations: Array<{ path: string; data?: Item | List }> = [
    ...snapshot.items
      .filter((item) => {
        const old = previousItems.get(item.uid)
        return !old || !sameRecord(old, item)
      })
      .map((item) => ({ path: `items/${item.uid}`, data: item })),
    ...snapshot.lists
      .filter((list) => {
        const old = previousLists.get(list.uid)
        return !old || !sameRecord(old, list)
      })
      .map((list) => ({ path: `lists/${list.uid}`, data: list })),
    ...previous.items
      .filter((item) => !snapshot.items.some((current) => current.uid === item.uid))
      .map((item) => ({ path: `items/${item.uid}` })),
    ...previous.lists
      .filter((list) => !snapshot.lists.some((current) => current.uid === list.uid))
      .map((list) => ({ path: `lists/${list.uid}` })),
  ]

  for (let start = 0; start < operations.length; start += 8) {
    const batch = writeBatch(firestore)
    for (const operation of operations.slice(start, start + 8)) {
      const reference = doc(firestore, 'users', userId, ...operation.path.split('/'))
      if (operation.data) batch.set(reference, operation.data)
      else batch.delete(reference)
    }
    await batch.commit()
  }
}
