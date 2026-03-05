export type ControlGroup = '조명' | '색상' | 'Effect'

export interface ShortcutConfig {
  smallDecrement?: string
  smallIncrement?: string
  largeDecrement?: string
  largeIncrement?: string
}

export interface FallbackRangeConfig {
  min: number
  max: number
  precision: number
  smallStep: number
  largeStep: number
}

export interface AdjustmentControlDefinition {
  id: string
  label: string
  group: ControlGroup
  parameterCandidates: string[]
  matchHints?: string[]
  fallback: FallbackRangeConfig
  shortcuts?: ShortcutConfig
}

export interface ControlRuntimeState {
  parameter: string
  displayLabel: string
  value: number
  defaultValue: number
  min: number
  max: number
  precision: number
  smallStep: number
  largeStep: number
  available: boolean
  loading: boolean
  error: string | null
}
