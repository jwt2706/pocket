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

function parseConfigObject(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    const openingBrace = value.indexOf('{')
    const closingBrace = value.lastIndexOf('}')
    if (openingBrace < 0 || closingBrace <= openingBrace) {
      throw new Error('Paste the Firebase config from Project settings > Your apps.')
    }

    const config: Record<string, unknown> = {}
    const properties = /(?:^|,)\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$]*))\s*:\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g
    const body = value.slice(openingBrace + 1, closingBrace)
    for (const match of body.matchAll(properties)) {
      const key = match[1] ?? match[2] ?? match[3]
      const literal = match[4]
      if (key in config) throw new Error(`Firebase config contains a duplicate ${key} field.`)
      config[key] = literal.startsWith('"')
        ? JSON.parse(literal)
        : literal.slice(1, -1).replace(/\\(['\\])/g, '$1')
    }

    if (!Object.keys(config).length) {
      throw new Error('Paste the Firebase config from Project settings > Your apps.')
    }
    return config
  }
}

export function parseFirebaseConfig(value: string): FirebaseOptions {
  const parsed = parseConfigObject(value)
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
