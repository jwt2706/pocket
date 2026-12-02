import { registerPlugin } from '@capacitor/core'

type RecognitionResult = {
  transcript: string
  isFinal: boolean
}

type RecognitionError = {
  code: number
}

type AndroidSpeechRecognitionPlugin = {
  isAvailable: () => Promise<{ available: boolean }>
  requestMicrophonePermission: () => Promise<void>
  start: (options: { language: string }) => Promise<void>
  stop: () => Promise<void>
  addListener(
    eventName: 'recognitionResult',
    listener: (event: RecognitionResult) => void
  ): Promise<{ remove: () => Promise<void> }>
  addListener(
    eventName: 'recognitionError',
    listener: (event: RecognitionError) => void
  ): Promise<{ remove: () => Promise<void> }>
  addListener(
    eventName: 'recognitionEnd',
    listener: () => void
  ): Promise<{ remove: () => Promise<void> }>
}

export const AndroidSpeechRecognition = registerPlugin<AndroidSpeechRecognitionPlugin>('AndroidSpeechRecognition')
