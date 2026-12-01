import * as chrono from 'chrono-node'

export type TaskDueFromText = {
  text: string
  date: string
  time: string
}

function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function removeDateText(text: string, start: number, end: number): string {
  const prefix = text
    .slice(0, start)
    .replace(/\b(?:due|on|by|for)\s+(?:(?:the|this|next|coming)\s+)?$|\b(?:the|this|next|coming)\s+$/i, '')
  return `${prefix} ${text.slice(end)}`
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/^[,;:]\s*|[,;:]\s*$/g, '')
    .trim()
}

function findOrdinalDate(text: string, referenceDate: Date): { date: Date; index: number; end: number } | null {
  const match = /\b(?:(?:due|on|by|for)\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b/i.exec(text)
  if (!match) return null

  const day = Number(match[1])
  if (day < 1 || day > 31) return null

  for (let monthOffset = 0; monthOffset <= 12; monthOffset += 1) {
    const monthStart = new Date(referenceDate.getFullYear(), referenceDate.getMonth() + monthOffset, 1)
    const date = new Date(monthStart.getFullYear(), monthStart.getMonth(), day)
    if (date.getMonth() !== monthStart.getMonth()) continue
    if (
      date.getFullYear() > referenceDate.getFullYear() ||
      date.getMonth() > referenceDate.getMonth() ||
      (date.getMonth() === referenceDate.getMonth() && date.getDate() >= referenceDate.getDate())
    ) {
      return { date, index: match.index, end: match.index + match[0].length }
    }
  }
  return null
}

export function extractTaskDueFromText(text: string, referenceDate = new Date()): TaskDueFromText | null {
  const parser = /^en-(?:gb|au|nz|ie|za)/i.test(navigator.language) ? chrono.en.GB : chrono.en.casual
  const results = parser.parse(text, referenceDate, { forwardDate: true })
  const result = results.find((candidate) =>
    (['year', 'month', 'day', 'weekday'] as const).some((component) => candidate.start.isCertain(component))
  )
  if (result) {
    const dueDate = result.start.date()
    if (Number.isNaN(dueDate.getTime())) return null

    const time = result.start.isCertain('hour')
      ? `${String(result.start.get('hour') ?? 0).padStart(2, '0')}:${String(result.start.get('minute') ?? 0).padStart(2, '0')}`
      : ''
    return {
      text: removeDateText(text, result.index, result.index + result.text.length),
      date: formatLocalDate(dueDate),
      time,
    }
  }

  const ordinal = findOrdinalDate(text, referenceDate)
  if (!ordinal) return null

  const remainingText = text.slice(ordinal.end)
  const timeResult = parser
    .parse(remainingText, ordinal.date, { forwardDate: true })
    .find((candidate) => candidate.start.isCertain('hour'))
  const hasNearbyTime =
    timeResult !== undefined && /^\s*(?:at\s+)?$/i.test(remainingText.slice(0, timeResult.index))
  const end = hasNearbyTime && timeResult ? ordinal.end + timeResult.index + timeResult.text.length : ordinal.end
  const time = hasNearbyTime && timeResult
    ? `${String(timeResult.start.get('hour') ?? 0).padStart(2, '0')}:${String(timeResult.start.get('minute') ?? 0).padStart(2, '0')}`
    : ''

  return {
    text: removeDateText(text, ordinal.index, end),
    date: formatLocalDate(ordinal.date),
    time,
  }
}
