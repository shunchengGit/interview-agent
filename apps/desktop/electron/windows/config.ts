export interface WindowSpec {
  width: number
  height: number
  minWidth: number
  minHeight: number
  maxWidth: number
  maxHeight: number
  resizable: boolean
  focusable: boolean
  decorated: boolean
}

/** interview-agent's main window: a normal app window (sidebar + pages). */
export const WINDOW_SPEC = {
  width: 1180, height: 760, minWidth: 900, minHeight: 600, maxWidth: 4000, maxHeight: 3000,
  resizable: true, focusable: true, decorated: true
}

/** The compact answer window during an interview. */
export const APP_COMPACT = { width: 420, height: 620, minWidth: 340, minHeight: 360 }
