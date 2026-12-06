import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeSnapshots, resolveSyncConflicts } from './syncMerge.ts'

const item = (overrides = {}) => ({
  uid: 'item-1',
  title: 'Original title',
  body: 'Original body',
  isTask: true,
  listId: null,
  parentId: null,
  progress: 0,
  progressFromSubtasks: false,
  due: null,
  priority: 0,
  manualOrder: 0,
  doneAt: null,
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
  ...overrides,
})

const snapshot = (items = []) => ({ items, lists: [] })

test('merges independent field changes from both devices', () => {
  const baseItem = item()
  const result = mergeSnapshots(
    snapshot([baseItem]),
    snapshot([item({ title: 'Local title', updatedAt: 2 })]),
    snapshot([item({ body: 'Remote body', updatedAt: 3 })])
  )

  assert.deepEqual(result.conflicts, [])
  assert.equal(result.snapshot.items[0].title, 'Local title')
  assert.equal(result.snapshot.items[0].body, 'Remote body')
  assert.equal(result.snapshot.items[0].updatedAt, 3)
})

test('reports same-field conflicts and applies the selected value', () => {
  const result = mergeSnapshots(
    snapshot([item()]),
    snapshot([item({ title: 'Local title', updatedAt: 2 })]),
    snapshot([item({ title: 'Remote title', updatedAt: 3 })])
  )

  assert.equal(result.conflicts.length, 1)
  assert.equal(result.conflicts[0].field, 'title')
  assert.equal(result.snapshot.items[0].title, 'Local title')
  assert.equal(
    resolveSyncConflicts(result, { [result.conflicts[0].key]: 'remote' }).items[0].title,
    'Remote title'
  )
})

test('treats a delete-versus-edit as one record conflict', () => {
  const result = mergeSnapshots(
    snapshot([item()]),
    snapshot([item({ deletedAt: 2, updatedAt: 2 })]),
    snapshot([item({ title: 'Remote edit', updatedAt: 3 })])
  )

  assert.equal(result.conflicts.length, 1)
  assert.equal(result.conflicts[0].field, '$record')
  const resolved = resolveSyncConflicts(result, { [result.conflicts[0].key]: 'remote' })
  assert.equal(resolved.items[0].title, 'Remote edit')
  assert.equal(resolved.items[0].deletedAt, null)
})

test('keeps new records created on just one device', () => {
  const newItem = item({ uid: 'new-item', title: 'New item' })
  const result = mergeSnapshots(snapshot(), snapshot([newItem]), snapshot())

  assert.deepEqual(result.conflicts, [])
  assert.deepEqual(result.snapshot.items, [newItem])
})

test('reports a physical delete versus an edit as a record conflict', () => {
  const result = mergeSnapshots(
    snapshot([item()]),
    snapshot(),
    snapshot([item({ title: 'Remote edit', updatedAt: 2 })])
  )

  assert.equal(result.conflicts.length, 1)
  assert.equal(result.conflicts[0].field, '$record')
  assert.deepEqual(
    resolveSyncConflicts(result, { [result.conflicts[0].key]: 'remote' }).items,
    [item({ title: 'Remote edit', updatedAt: 2 })]
  )
})
