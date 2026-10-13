import type { Gate } from '../types'

// `git [-C dir] [-c k=v] commit|push`, at the start of any chained segment.
const GIT = /^git(?:\s+-[Cc]\s+\S+)*\s+(commit|push)(?:\s|$)/

export const classify = (command: string): Gate[] => {
  const gates = new Set<Gate>()
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const m = GIT.exec(part.trim())
    if (m) gates.add(m[1] as Gate)
  }
  return [...gates]
}

// Which gate a review skill (or slash command) satisfies.
export const reviewFor = (skill: string): Gate | null =>
  /(?:^|:)security-review$/.test(skill) ? 'push'
  : /(?:^|:)(?:code-)?review$/.test(skill) ? 'commit'
  : null

export const REVIEW: Record<Gate, string> = { commit: '/code-review', push: '/security-review' }
