import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isSyncSnapshot,
  isTailscaleAddress,
  parseSyncInvitation,
  parseSyncRequest,
  parseSyncResponse,
} from './syncProtocol.ts'

const item = {
  uid: 'item-1',
  title: 'Task',
  body: '',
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
}

const snapshot = { items: [item], lists: [] }

test('only accepts Tailscale IPv4 addresses', () => {
  assert.equal(isTailscaleAddress('100.64.0.1'), true)
  assert.equal(isTailscaleAddress('100.127.255.255'), true)
  assert.equal(isTailscaleAddress('100.63.0.1'), false)
  assert.equal(isTailscaleAddress('192.168.1.2'), false)
  assert.equal(isTailscaleAddress('100.128.0.1'), false)
})

test('validates pairing invitations before accepting their endpoint and secret', () => {
  const invitation = {
    type: 'pocket-sync-invitation',
    version: 1,
    deviceId: 'device-1',
    deviceName: 'Pocket Linux',
    address: '100.80.1.2',
    secret: 'pairing-secret-that-is-long-enough',
  }

  assert.deepEqual(parseSyncInvitation(JSON.stringify(invitation)), invitation)
  assert.throws(() => parseSyncInvitation(JSON.stringify({ ...invitation, address: '192.168.1.2' })))
  assert.throws(() => parseSyncInvitation(JSON.stringify({ ...invitation, secret: 'short' })))
})

test('rejects malformed or duplicate records in sync snapshots', () => {
  assert.equal(isSyncSnapshot(snapshot), true)
  assert.equal(isSyncSnapshot({ items: [item, item], lists: [] }), false)
  assert.equal(isSyncSnapshot({ items: [{ ...item, priority: 99 }], lists: [] }), false)
})

test('validates sync messages and surfaces remote errors', () => {
  const request = {
    type: 'pocket-sync-request',
    version: 1,
    deviceId: 'device-1',
    deviceName: 'Pocket Android',
    baseline: null,
    snapshot,
  }
  const response = {
    type: 'pocket-sync-response',
    version: 1,
    deviceId: 'device-2',
    deviceName: 'Pocket Linux',
    snapshot,
  }

  assert.equal(parseSyncRequest(JSON.stringify(request)).deviceId, 'device-1')
  assert.equal(parseSyncResponse(JSON.stringify(response)).deviceName, 'Pocket Linux')
  assert.throws(() => parseSyncRequest(JSON.stringify({ ...request, snapshot: {} })))
  assert.throws(() => parseSyncResponse(JSON.stringify({ error: 'Peer rejected sync.' })), /Peer rejected sync/)
})
