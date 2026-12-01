import type { Item } from './db'

export type ReminderKind = 'day-before' | 'due-day'
export type QuickRescheduleInterval = 'day' | 'week' | 'month' | 'year'

export interface TaskReminder {
  id: number
  itemUid: string
  title: string
  kind: ReminderKind
  at: Date
}

function parseDueDate(due: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(due)
  if (!match) return null

  const [, yearText, monthText, dayText, hourText, minuteText] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const hour = Number(hourText ?? 0)
  const minute = Number(minuteText ?? 0)
  const date = new Date(year, month - 1, day)
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    hour > 23 ||
    minute > 59
  ) {
    return null
  }
  return date
}

function reminderId(uid: string, kind: ReminderKind): number {
  let hash = 0x811c9dc5
  for (const character of `${uid}:${kind}`) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193)
  }
  return (hash >>> 0) & 0x7fffffff || 1
}

export function getTaskReminders(items: Item[], now: number): TaskReminder[] {
  const reminders: TaskReminder[] = []
  for (const item of items) {
    if (!item.isTask || item.doneAt || item.deletedAt || !item.due) continue
    const dueDate = parseDueDate(item.due)
    if (!dueDate) continue

    const schedules: { kind: ReminderKind; at: Date }[] = [
      { kind: 'day-before', at: new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate() - 1) },
      { kind: 'due-day', at: dueDate },
    ]
    for (const schedule of schedules) {
      if (schedule.at.getTime() <= now) continue
      reminders.push({
        id: reminderId(item.uid, schedule.kind),
        itemUid: item.uid,
        title: item.title,
        ...schedule,
      })
    }
  }
  return reminders
}

function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function rescheduleDueFromToday(
  due: string,
  interval: QuickRescheduleInterval,
  today = new Date()
): string | null {
  const originalDueDate = parseDueDate(due)
  if (!originalDueDate) return null

  const year = today.getFullYear()
  const month = today.getMonth()
  const day = today.getDate()
  let nextDate: Date
  if (interval === 'day' || interval === 'week') {
    nextDate = new Date(year, month, day + (interval === 'day' ? 1 : 7))
  } else if (interval === 'month') {
    const nextMonth = month + 1
    const nextYear = year + Math.floor(nextMonth / 12)
    const normalizedMonth = nextMonth % 12
    const lastDay = new Date(nextYear, normalizedMonth + 1, 0).getDate()
    nextDate = new Date(nextYear, normalizedMonth, Math.min(day, lastDay))
  } else {
    const nextYear = year + 1
    const lastDay = new Date(nextYear, month + 1, 0).getDate()
    nextDate = new Date(nextYear, month, Math.min(day, lastDay))
  }

  const time = due.length > 10 ? due.slice(11, 16) : ''
  return `${formatLocalDate(nextDate)}${time ? `T${time}` : ''}`
}

export function parseQuickRescheduleInterval(value: string | null): QuickRescheduleInterval {
  if (value === 'week' || value === 'month' || value === 'year') return value
  return 'day'
}

export function quickRescheduleLabel(interval: QuickRescheduleInterval): string {
  switch (interval) {
    case 'day':
      return '1 day'
    case 'week':
      return '1 week'
    case 'month':
      return '1 month'
    case 'year':
      return '1 year'
  }
}
