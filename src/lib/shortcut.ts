export const normalizeShortcut = (shortcut: string): string => {
  return shortcut
    .trim()
    .toLowerCase()
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
    .join('+')
}

export const doesShortcutMatch = (event: KeyboardEvent, shortcut?: string): boolean => {
  if (!shortcut) {
    return false
  }

  const normalized = normalizeShortcut(shortcut)
  const parts = normalized.split('+')
  const key = parts[parts.length - 1]

  const expectedShift = parts.includes('shift')
  const expectedCtrl = parts.includes('ctrl') || parts.includes('control')
  const expectedAlt = parts.includes('alt') || parts.includes('option')
  const expectedMeta = parts.includes('meta') || parts.includes('cmd') || parts.includes('command')

  if (event.shiftKey !== expectedShift) {
    return false
  }
  if (event.ctrlKey !== expectedCtrl) {
    return false
  }
  if (event.altKey !== expectedAlt) {
    return false
  }
  if (event.metaKey !== expectedMeta) {
    return false
  }

  return event.key.toLowerCase() === key
}
