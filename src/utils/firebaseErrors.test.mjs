import assert from 'node:assert/strict'
import test from 'node:test'
import { getFirebaseErrorMessage } from './firebaseErrors.ts'

test('turns common Firebase authentication and access failures into actionable messages', () => {
  assert.match(getFirebaseErrorMessage({ code: 'auth/invalid-credential' }), /Add this user/)
  assert.match(getFirebaseErrorMessage({ code: 'auth/operation-not-allowed' }), /Enable Email\/Password/)
  assert.match(getFirebaseErrorMessage({ code: 'permission-denied' }), /security rules/)
})
