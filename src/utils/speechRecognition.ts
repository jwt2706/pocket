type SpeechResult = {
  readonly length: number
  readonly isFinal: boolean
  readonly [index: number]: { readonly transcript: string }
}

type SpeechResultEvent = {
  readonly results: ArrayLike<SpeechResult>
}

type SpeechErrorEvent = {
  readonly error: string
}

export type LocalSpeechRecognition = {
  processLocally: boolean
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: SpeechResultEvent) => void) | null
  onerror: ((event: SpeechErrorEvent) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

type LocalSpeechRecognitionConstructor = {
  new (): LocalSpeechRecognition
  install?: (options: { langs: string[]; quality: 'dictation' }) => Promise<boolean>
}

declare global {
  interface Window {
    SpeechRecognition?: LocalSpeechRecognitionConstructor
  }
}

export function installOnDeviceSpeechModel(language: string): Promise<boolean> {
  const SpeechRecognition = window.SpeechRecognition
  if (!SpeechRecognition?.install) {
    throw new Error('On-device speech recognition is not supported in this browser.')
  }
  return SpeechRecognition.install({ langs: [language], quality: 'dictation' })
}

export function createOnDeviceSpeechRecognition(language: string): LocalSpeechRecognition {
  const SpeechRecognition = window.SpeechRecognition
  if (!SpeechRecognition) {
    throw new Error('On-device speech recognition is not supported in this browser.')
  }

  const recognition = new SpeechRecognition()
  if (!('processLocally' in recognition)) {
    throw new Error('On-device speech recognition is not supported in this browser.')
  }

  recognition.processLocally = true
  recognition.lang = language
  recognition.continuous = true
  recognition.interimResults = true
  recognition.maxAlternatives = 1
  return recognition
}
