import assert from 'node:assert/strict'
import test from 'node:test'
import { firebaseConfigAppName, parseFirebaseConfig } from './firebaseConfig.ts'

const config = {
  apiKey: 'web-api-key',
  authDomain: 'pocket.example.firebaseapp.com',
  projectId: 'pocket-example',
  appId: '1:123:web:abc',
}

test('accepts a Firebase web app config and selects an app name deterministically', () => {
  assert.deepEqual(parseFirebaseConfig(JSON.stringify(config)), config)
  assert.deepEqual(
    parseFirebaseConfig(`const firebaseConfig = {
      apiKey: "${config.apiKey}",
      authDomain: "${config.authDomain}",
      projectId: "${config.projectId}",
      appId: "${config.appId}",
    };`),
    config
  )
  assert.equal(firebaseConfigAppName(config), firebaseConfigAppName(config))
  assert.equal(firebaseConfigAppName(config), firebaseConfigAppName({ ...config }))
})

test('rejects malformed or incomplete Firebase configs', () => {
  assert.throws(() => parseFirebaseConfig('{'))
  assert.throws(() => parseFirebaseConfig('[]'))
  assert.throws(() => parseFirebaseConfig(JSON.stringify({ ...config, projectId: '' })), /projectId/)
  assert.throws(() => parseFirebaseConfig(JSON.stringify({ ...config, databaseURL: {} })), /databaseURL/)
})
