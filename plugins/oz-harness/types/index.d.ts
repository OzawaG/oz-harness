export type Gate = 'commit' | 'push'

/** What the band draws, trimmed from $.session.usage's breakdown. */
export type ContextView = {
  categories: { name: string; tokens: number; color: string; kind: 'used' | 'free' | 'buffer' | 'deferred' }[]
  total: number
  max: number
  percentage: number
  compactsAt?: number
}

declare module 'claude-code' {
  interface PluginState {
    'oz-harness': {
      reviewed: Record<Gate, boolean>
      context: ContextView | null
    }
  }
}
