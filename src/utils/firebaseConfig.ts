import type { FirebaseOptions } from 'firebase/app'

export const FIREBASE_CONFIG_KEY = 'pocket-firebase-config'

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function requiredStringField(config: Record<string, unknown>, key: string): string {
  const value = config[key]
  if (!isNonEmptyString(value)) throw new Error(`Firebase config is missing ${key}.`)
  return value
}

export function parseFirebaseConfig(value: string): FirebaseOptions {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new Error('Enter a valid JSON Firebase web app config.')
  }

  if (!isRecord(parsed)) {
    throw new Error('Firebase config must be a JSON object.')
  }

  const config = parsed
  for (const key of ['databaseURL', 'storageBucket', 'messagingSenderId', 'measurementId']) {
    if (config[key] !== undefined && typeof config[key] !== 'string') {
      throw new Error(`Firebase config field ${key} must be a string.`)
    }
  }

  return {
    apiKey: requiredStringField(config, 'apiKey'),
    authDomain: requiredStringField(config, 'authDomain'),
    projectId: requiredStringField(config, 'projectId'),
    appId: requiredStringField(config, 'appId'),
    ...(typeof config.databaseURL === 'string' ? { databaseURL: config.databaseURL } : {}),
    ...(typeof config.storageBucket === 'string' ? { storageBucket: config.storageBucket } : {}),
    ...(typeof config.messagingSenderId === 'string' ? { messagingSenderId: config.messagingSenderId } : {}),
    ...(typeof config.measurementId === 'string' ? { measurementId: config.measurementId } : {}),
  }
}

export function firebaseConfigAppName(config: FirebaseOptions): string {
  const value = JSON.stringify([config.projectId, config.appId, config.apiKey])
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619)
  }
  return `pocket-${(hash >>> 0).toString(16)}`
}
