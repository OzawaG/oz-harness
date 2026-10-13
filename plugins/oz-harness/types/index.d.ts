export type Gate = 'commit' | 'push'

export type ContextItem = { name: string; tokens: number }

/** What the band draws, trimmed from $.session.usage's breakdown. */
export type ContextView = {
  categories: {
    name: string
    tokens: number
    kind: 'used' | 'free' | 'buffer' | 'deferred'
    /** Per-item tokens where the breakdown lists them (skills, MCP, memory, agents). */
    items?: ContextItem[]
  }[]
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
      /** The view before the last turn: what the animation grows from. */
      previous: ContextView | null
      /** Animation progress, 0..1; 1 at rest. */
      progress: number
      /** The category whose items are expanded, by name. */
      expanded: string | null
      /** Legend and details folded away, the bar alone left; kept across sessions in $.store. */
      legendHidden: boolean
    }
  }
}
