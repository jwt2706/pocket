const messages: Record<string, string> = {
  'auth/invalid-api-key': 'Firebase rejected this config. Check the web app config and API key restrictions.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/weak-password': 'This password does not meet Firebase password requirements.',
  'auth/invalid-credential': 'Email or password is incorrect. Add this user in Firebase Authentication if needed.',
  'auth/wrong-password': 'Email or password is incorrect. Add this user in Firebase Authentication if needed.',
  'auth/user-not-found': 'Email or password is incorrect. Add this user in Firebase Authentication if needed.',
  'auth/too-many-requests': 'Too many sign-in attempts. Wait a bit and try again.',
  'auth/network-request-failed': 'Could not reach Firebase. Check your internet connection.',
  'auth/operation-not-allowed': 'Enable Email/Password sign-in in Firebase Authentication.',
  'permission-denied': 'Firebase denied access. Check your Firestore security rules.',
  unavailable: 'Could not reach Firebase. Check your internet connection.',
}

export function getFirebaseErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    const message = messages[error.code]
    if (message) return message
  }
  if (error instanceof Error) return error.message
  return 'Firebase connection failed. Check your settings and try again.'
}
