import { create } from 'zustand'
import type { ClaudeBridgeStatus } from '../../../../shared/types'

/** UI-Zustand der Claude-Steuerung (Status-Chip, Aktivitäts-Puls, Log). */
interface ClaudeUiState {
  status: ClaudeBridgeStatus | null
  /** Zeitpunkt der letzten Claude-Aktion (für den Puls in der Statusleiste). */
  lastActivity: number
  /** Laufendes Tool (oder null). */
  busyTool: string | null
  log: { at: number; tool: string; ok: boolean; note: string }[]
  setStatus: (s: ClaudeBridgeStatus) => void
  begin: (tool: string) => void
  end: (tool: string, ok: boolean, note: string) => void
}

export const useClaudeStore = create<ClaudeUiState>((set) => ({
  status: null,
  lastActivity: 0,
  busyTool: null,
  log: [],
  setStatus: (status) => set({ status }),
  begin: (tool) => set({ busyTool: tool, lastActivity: Date.now() }),
  end: (tool, ok, note) =>
    set((s) => ({
      busyTool: null,
      lastActivity: Date.now(),
      log: [{ at: Date.now(), tool, ok, note }, ...s.log].slice(0, 30)
    }))
}))
