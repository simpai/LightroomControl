import { createStore } from 'zustand/vanilla'
import { createJSONStorage, persist } from 'zustand/middleware'
import { CONTROL_DEFINITIONS } from './controlDefinitions'
import { LightroomWsClient } from './lightroomWsClient'
import type { AdjustmentControlDefinition, ControlRuntimeState } from './types'

type ConnectionStatus = 'disconnected' | 'connecting' | 'connected'

interface ConnectionConfig {
  host: string
  port: number | null
  appName: string
  appVersion: string
  clientGuid: string | null
}

interface PersistedControllerState {
  connection: ConnectionConfig
}

interface LastSetStatus {
  controlId: string
  parameter: string
  value: number
  success: boolean
  message: string
  at: string
}

export interface ControllerStoreState extends PersistedControllerState {
  status: ConnectionStatus
  connectionError: string | null
  lightroomVersion: string | null
  lastSetStatus: LastSetStatus | null
  controls: AdjustmentControlDefinition[]
  controlStates: Record<string, ControlRuntimeState>
  selectedControlIndex: number
  setConnectionHost: (host: string) => void
  setConnectionPort: (port: number | null) => void
  requestPreInteractionRefresh: () => void
  connect: () => Promise<void>
  disconnect: () => void
  refreshControls: () => Promise<void>
  previousPhoto: () => Promise<void>
  nextPhoto: () => Promise<void>
  selectControlById: (controlId: string) => void
  focusNextControl: () => void
  focusPreviousControl: () => void
  setControlValue: (controlId: string, value: number) => void
  adjustControlByStep: (controlId: string, delta: number) => void
  adjustSelectedControl: (direction: 1 | -1, useLargeStep: boolean) => void
}

const DEFAULT_CONNECTION: ConnectionConfig = {
  host: typeof window !== 'undefined' ? window.location.hostname || '127.0.0.1' : '127.0.0.1',
  port: null,
  appName: 'LightroomControl PWA',
  appVersion: '0.1.0',
  clientGuid: null,
}

let client: LightroomWsClient | null = null
let connectSequence = 0
let interactionQueue: Promise<void> = Promise.resolve()
const PHOTO_NAVIGATION_SYNC_DELAY_MS = 120

const isTimeoutError = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false
  }
  return error.message.includes('시간 초과') || error.message.toLowerCase().includes('timeout')
}

const isValidPort = (port: number | null): port is number => {
  return port !== null && Number.isInteger(port) && port > 0 && port <= 65535
}

const clamp = (value: number, min: number, max: number): number => {
  return Math.min(max, Math.max(min, value))
}

const precisionToDigits = (precision: number): number => {
  if (precision >= 1 || precision <= 0) {
    return 0
  }
  return Math.min(6, Math.ceil(Math.abs(Math.log10(precision))))
}

const roundToPrecision = (value: number, precision: number): number => {
  if (precision <= 0) {
    return value
  }
  return Number(value.toFixed(precisionToDigits(precision)))
}

const normalizePrecision = (precision: number, smallStep: number): number => {
  const safePrecision = precision > 0 ? precision : 0
  const safeSmallStep = smallStep > 0 ? smallStep : 0

  if (safePrecision > 0 && safeSmallStep > 0) {
    return Math.min(safePrecision, safeSmallStep)
  }
  if (safeSmallStep > 0) {
    return safeSmallStep
  }
  if (safePrecision > 0) {
    return safePrecision
  }
  return 1
}

const queueInteraction = (work: () => Promise<void>): void => {
  interactionQueue = interactionQueue
    .catch(() => undefined)
    .then(work)
    .catch(() => undefined)
}

const sleep = async (ms: number): Promise<void> => {
  await new Promise((resolve) => window.setTimeout(resolve, ms))
}

const parseDelimitedString = (text: string): string[] => {
  const trimmed = text.trim()
  if (!trimmed) {
    return []
  }

  if (
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}'))
  ) {
    try {
      const parsed = JSON.parse(trimmed)
      return asArray(parsed).map((entry) => String(entry))
    } catch {
      // continue
    }
  }

  if (trimmed.includes(',')) {
    const split = trimmed
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
    if (split.length > 1) {
      return split
    }
  }

  return [trimmed]
}

const asArray = (value: unknown): unknown[] => {
  if (Array.isArray(value)) {
    return value
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    const numericKeys = entries.filter(([key]) => !Number.isNaN(Number(key)))
    if (numericKeys.length > 0) {
      return numericKeys.sort((a, b) => Number(a[0]) - Number(b[0])).map((entry) => entry[1])
    }
    return Object.values(value as Record<string, unknown>)
  }
  if (value === undefined || value === null) {
    return []
  }
  if (typeof value === 'string') {
    return parseDelimitedString(value)
  }
  return [value]
}

const pickFirstValue = (value: unknown): unknown => {
  if (value === undefined || value === null) {
    return null
  }

  if (Array.isArray(value)) {
    return value.length > 0 ? pickFirstValue(value[0]) : null
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) {
      return null
    }
    const numericEntries = entries
      .filter(([key]) => !Number.isNaN(Number(key)))
      .sort((a, b) => Number(a[0]) - Number(b[0]))
    if (numericEntries.length > 0) {
      return pickFirstValue(numericEntries[0][1])
    }
    return pickFirstValue(entries[0][1])
  }

  return value
}

const asNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  const parsed = Number(value)
  if (Number.isFinite(parsed)) {
    return parsed
  }
  return null
}

const asFirstNumber = (value: unknown): number | null => {
  return asNumber(pickFirstValue(value))
}

const asFirstString = (value: unknown): string | null => {
  const first = pickFirstValue(value)
  if (first === undefined || first === null) {
    return null
  }
  return String(first)
}

const collectStringValues = (value: unknown, output: string[]): void => {
  if (value === undefined || value === null) {
    return
  }

  if (typeof value === 'string') {
    output.push(...parseDelimitedString(value))
    return
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectStringValues(item, output)
    }
    return
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    const numericEntries = entries
      .filter(([key]) => !Number.isNaN(Number(key)))
      .sort((a, b) => Number(a[0]) - Number(b[0]))

    if (numericEntries.length > 0) {
      for (const [, entryValue] of numericEntries) {
        collectStringValues(entryValue, output)
      }
      return
    }

    for (const [, entryValue] of entries) {
      collectStringValues(entryValue, output)
    }
    return
  }

  output.push(String(value))
}

const asStringArray = (value: unknown): string[] => {
  const raw: string[] = []
  collectStringValues(value, raw)

  const normalized: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) {
      continue
    }
    seen.add(trimmed)
    normalized.push(trimmed)
  }
  return normalized
}

const buildInitialControlStates = (): Record<string, ControlRuntimeState> => {
  const states: Record<string, ControlRuntimeState> = {}
  for (const control of CONTROL_DEFINITIONS) {
    states[control.id] = {
      parameter: control.parameterCandidates[0],
      displayLabel: control.label,
      value: 0,
      defaultValue: 0,
      min: control.fallback.min,
      max: control.fallback.max,
      precision: control.fallback.precision,
      smallStep: control.fallback.smallStep,
      largeStep: control.fallback.largeStep,
      available: true,
      loading: false,
      error: null,
    }
  }
  return states
}

const resolveParameterName = (
  control: AdjustmentControlDefinition,
  availableParams: string[],
): string => {
  const candidates = new Set(availableParams)
  for (const candidate of control.parameterCandidates) {
    if (candidates.has(candidate)) {
      return candidate
    }
  }

  const normalizedNames = new Map<string, string>()
  for (const name of availableParams) {
    normalizedNames.set(name.toLowerCase().replace(/[^a-z0-9]/g, ''), name)
  }

  for (const candidate of control.parameterCandidates) {
    const normalized = candidate.toLowerCase().replace(/[^a-z0-9]/g, '')
    const exact = normalizedNames.get(normalized)
    if (exact) {
      return exact
    }
  }

  const hints = [control.label, ...(control.matchHints ?? [])].map((hint) => hint.toLowerCase())
  for (const name of availableParams) {
    const lowered = name.toLowerCase()
    if (hints.some((hint) => lowered.includes(hint))) {
      return name
    }
  }

  return control.parameterCandidates[0]
}

const sendSetValue = async (
  controlId: string,
  value: number,
  set: (fn: (state: ControllerStoreState) => ControllerStoreState) => void,
  get: () => ControllerStoreState,
) => {
  const activeClient = client
  if (!activeClient || get().status !== 'connected') {
    return
  }

  const controlState = get().controlStates[controlId]
  if (!controlState?.available) {
    return
  }

  try {
    await activeClient.call('setValue', [controlState.parameter, value])
    set((state) => ({
      ...state,
      lastSetStatus: {
        controlId,
        parameter: controlState.parameter,
        value,
        success: true,
        message: '적용됨',
        at: new Date().toISOString(),
      },
    }))
  } catch (error) {
    const message = error instanceof Error ? error.message : 'setValue 요청 실패'
    if (get().status === 'connected') {
      set((state) => ({
        ...state,
        connectionError: `${controlState.parameter} setValue 실패: ${message}`,
        lastSetStatus: {
          controlId,
          parameter: controlState.parameter,
          value,
          success: false,
          message,
          at: new Date().toISOString(),
        },
        controlStates: {
          ...state.controlStates,
          [controlId]: {
            ...state.controlStates[controlId],
            error: message,
          },
        },
      }))
    }
  }
}

const navigatePhoto = async (
  message: 'previousPhoto' | 'nextPhoto',
  set: (fn: (state: ControllerStoreState) => ControllerStoreState) => void,
  get: () => ControllerStoreState,
): Promise<void> => {
  const activeClient = client
  if (!activeClient || get().status !== 'connected') {
    return
  }

  try {
    await activeClient.call(message)
    await sleep(PHOTO_NAVIGATION_SYNC_DELAY_MS)
    await runRefresh(set, get)
  } catch (error) {
    const messageText = error instanceof Error ? error.message : `${message} 호출 실패`
    set((state) => ({
      ...state,
      connectionError: messageText,
    }))
  }
}

const applyControlValue = (
  controlId: string,
  inputValue: number,
  set: (fn: (state: ControllerStoreState) => ControllerStoreState) => void,
  get: () => ControllerStoreState,
): void => {
  const controlState = get().controlStates[controlId]
  if (!controlState || !controlState.available) {
    return
  }

  const clamped = clamp(inputValue, controlState.min, controlState.max)
  const rounded = roundToPrecision(clamped, controlState.precision)

  set((state) => ({
    ...state,
    controlStates: {
      ...state.controlStates,
      [controlId]: {
        ...state.controlStates[controlId],
        value: rounded,
        error: null,
      },
    },
  }))

  void sendSetValue(controlId, rounded, set, get)
}

const hydrateControls = async (
  wsClient: LightroomWsClient,
  set: (fn: (state: ControllerStoreState) => ControllerStoreState) => void,
  get: () => ControllerStoreState,
  options?: { showLoading?: boolean },
) => {
  const showLoading = options?.showLoading ?? false
  let availableParams: string[] = []
  try {
    const response = await wsClient.call('getParameterNames')
    availableParams = asStringArray(response)
  } catch {
    availableParams = []
  }

  const controls = get().controls
  const resolvedParams = new Map<string, string>()
  for (const control of controls) {
    resolvedParams.set(control.id, resolveParameterName(control, availableParams))
  }

  set((state) => {
    const nextControlStates: Record<string, ControlRuntimeState> = { ...state.controlStates }
    for (const control of controls) {
      const parameter = resolvedParams.get(control.id) ?? control.parameterCandidates[0]
      nextControlStates[control.id] = {
        ...nextControlStates[control.id],
        parameter,
        loading: showLoading,
        error: null,
      }
    }
    return { ...state, controlStates: nextControlStates }
  })

  const resolvedStates = await Promise.all(
    controls.map(async (control) => {
      const parameter = resolvedParams.get(control.id) ?? control.parameterCandidates[0]
      try {
        const [rangeResponse, valueResponse, defaultResponse, labelResponse] = await Promise.all([
          wsClient.call('getRange', [parameter]),
          wsClient.call('getValue', [parameter]),
          wsClient.call('getDefault', [parameter]),
          wsClient.call('getLabel', [parameter]),
        ])

        const rangeValues = asArray(rangeResponse).map((value) => asNumber(value))
        const [min, max, precision, smallStep, largeStep] = rangeValues
        const currentValue = asFirstNumber(valueResponse)
        const defaultValue = asFirstNumber(defaultResponse)
        const displayLabel = asFirstString(labelResponse)

        const candidateSmallStep = smallStep ?? control.fallback.smallStep
        const nextSmallStep = candidateSmallStep > 0
          ? candidateSmallStep
          : control.fallback.smallStep
        const nextPrecision = normalizePrecision(
          precision ?? control.fallback.precision,
          nextSmallStep,
        )

        return {
          id: control.id,
          patch: (prev: ControlRuntimeState): ControlRuntimeState => ({
            ...prev,
            parameter,
            displayLabel: displayLabel || parameter || control.label,
            min: min ?? control.fallback.min,
            max: max ?? control.fallback.max,
            precision: nextPrecision,
            smallStep: nextSmallStep,
            largeStep: largeStep ?? control.fallback.largeStep,
            value: currentValue ?? prev.value,
            defaultValue: defaultValue ?? prev.defaultValue,
            available: true,
            loading: false,
            error: null,
          }),
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : '파라미터를 불러오지 못했습니다.'
        return {
          id: control.id,
          patch: (prev: ControlRuntimeState): ControlRuntimeState => ({
            ...prev,
            available: false,
            loading: false,
            error: message,
          }),
        }
      }
    }),
  )

  set((state) => {
    const nextControlStates: Record<string, ControlRuntimeState> = { ...state.controlStates }
    for (const resolved of resolvedStates) {
      nextControlStates[resolved.id] = resolved.patch(nextControlStates[resolved.id])
    }
    return {
      ...state,
      controlStates: nextControlStates,
    }
  })
}

const runRefresh = async (
  set: (fn: (state: ControllerStoreState) => ControllerStoreState) => void,
  get: () => ControllerStoreState,
): Promise<void> => {
  const activeClient = client
  if (!activeClient || get().status !== 'connected') {
    return
  }
  await hydrateControls(activeClient, set, get)
}

export const controllerStore = createStore<ControllerStoreState>()(
  persist(
    (set, get) => ({
      connection: DEFAULT_CONNECTION,
      status: 'disconnected',
      connectionError: null,
      lightroomVersion: null,
      lastSetStatus: null,
      controls: CONTROL_DEFINITIONS,
      controlStates: buildInitialControlStates(),
      selectedControlIndex: 0,

      setConnectionHost: (host) => {
        set((state) => ({
          ...state,
          connection: {
            ...state.connection,
            host,
          },
        }))
      },

      setConnectionPort: (port) => {
        set((state) => ({
          ...state,
          connection: {
            ...state.connection,
            port,
          },
        }))
      },

      requestPreInteractionRefresh: () => {
        if (get().status !== 'connected') {
          return
        }
        queueInteraction(async () => {
          await runRefresh(set, get)
        })
      },

      connect: async () => {
        const sequence = ++connectSequence
        const { host, port, appName, appVersion, clientGuid } = get().connection
        if (!isValidPort(port)) {
          set((state) => ({
            ...state,
            status: 'disconnected',
            connectionError: '포트 번호를 입력하세요. (1~65535)',
            lightroomVersion: null,
          }))
          return
        }
        const url = `ws://${host}:${port}`

        if (client) {
          client.disconnect()
          client = null
        }

        set((state) => ({
          ...state,
          status: 'connecting',
          connectionError: null,
          lightroomVersion: null,
        }))

        const wsClient = new LightroomWsClient({ url })

        try {
          await wsClient.connect()

          let registerResponse: unknown
          try {
            registerResponse = await wsClient.register(appName, appVersion, clientGuid)
          } catch (error) {
            if (!clientGuid || !isTimeoutError(error)) {
              throw error
            }

            // Some environments fail to respond when reusing an old client GUID.
            registerResponse = await wsClient.register(appName, appVersion, null)
          }
          const registerValues = asArray(registerResponse)
          const nextClientGuid =
            typeof registerValues[0] === 'string' ? registerValues[0] : clientGuid
          const version = typeof registerValues[1] === 'string' ? registerValues[1] : null

          if (sequence !== connectSequence) {
            wsClient.disconnect()
            return
          }

          client = wsClient

          set((state) => ({
            ...state,
            status: 'connected',
            connectionError: null,
            lightroomVersion: version,
            connection: {
              ...state.connection,
              clientGuid: nextClientGuid,
            },
          }))

          await runRefresh(set, get)
        } catch (error) {
          wsClient.disconnect()
          if (sequence !== connectSequence) {
            return
          }

          client = null
          set((state) => ({
            ...state,
            status: 'disconnected',
            lightroomVersion: null,
            connectionError:
              error instanceof Error ? error.message : 'Lightroom 연결 중 오류가 발생했습니다.',
          }))
        }
      },

      disconnect: () => {
        connectSequence += 1
        if (client) {
          client.disconnect()
          client = null
        }
        set((state) => ({
          ...state,
          status: 'disconnected',
          lightroomVersion: null,
          connectionError: null,
          lastSetStatus: null,
        }))
      },

      refreshControls: async () => {
        await runRefresh(set, get)
      },

      previousPhoto: async () => {
        queueInteraction(async () => {
          await navigatePhoto('previousPhoto', set, get)
        })
      },

      nextPhoto: async () => {
        queueInteraction(async () => {
          await navigatePhoto('nextPhoto', set, get)
        })
      },

      selectControlById: (controlId) => {
        const index = get().controls.findIndex((control) => control.id === controlId)
        if (index < 0) {
          return
        }
        const changed = get().selectedControlIndex !== index
        set((state) => {
          if (state.selectedControlIndex === index) {
            return state
          }
          return { ...state, selectedControlIndex: index }
        })
        if (changed) {
          get().requestPreInteractionRefresh()
        }
      },

      focusNextControl: () => {
        const count = get().controls.length
        if (count === 0) {
          return
        }
        const nextIndex = (get().selectedControlIndex + 1) % count
        const nextControl = get().controls[nextIndex]
        if (nextControl) {
          get().selectControlById(nextControl.id)
        }
      },

      focusPreviousControl: () => {
        const count = get().controls.length
        if (count === 0) {
          return
        }
        const nextIndex = (get().selectedControlIndex - 1 + count) % count
        const nextControl = get().controls[nextIndex]
        if (nextControl) {
          get().selectControlById(nextControl.id)
        }
      },

      setControlValue: (controlId, inputValue) => {
        if (get().status === 'connected') {
          queueInteraction(async () => {
            await runRefresh(set, get)
            applyControlValue(controlId, inputValue, set, get)
          })
          return
        }
        applyControlValue(controlId, inputValue, set, get)
      },

      adjustControlByStep: (controlId, delta) => {
        if (get().status === 'connected') {
          queueInteraction(async () => {
            await runRefresh(set, get)
            const freshState = get().controlStates[controlId]
            if (!freshState || !freshState.available) {
              return
            }
            applyControlValue(controlId, freshState.value + delta, set, get)
          })
          return
        }

        const controlState = get().controlStates[controlId]
        if (!controlState || !controlState.available) {
          return
        }
        applyControlValue(controlId, controlState.value + delta, set, get)
      },

      adjustSelectedControl: (direction, useLargeStep) => {
        const selected = get().controls[get().selectedControlIndex]
        if (!selected) {
          return
        }
        const state = get().controlStates[selected.id]
        if (!state || !state.available) {
          return
        }
        const delta = direction * (useLargeStep ? state.largeStep : state.smallStep)
        get().adjustControlByStep(selected.id, delta)
      },
    }),
    {
      name: 'lightroom-controller-storage',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        connection: state.connection,
      }),
      merge: (persistedState, currentState) => {
        const persisted = persistedState as PersistedControllerState | undefined
        const persistedPort = persisted?.connection?.port
        const normalizedPort = typeof persistedPort === 'number' && Number.isInteger(persistedPort)
          ? persistedPort
          : null
        const merged: ControllerStoreState = {
          ...currentState,
          ...persisted,
          connection: {
            ...currentState.connection,
            ...(persisted?.connection ?? {}),
            port: normalizedPort,
          },
        }

        if (typeof window !== 'undefined') {
          const runtimeHost = window.location.hostname
          const usingLoopback = merged.connection.host === '127.0.0.1' || merged.connection.host === 'localhost'
          if (runtimeHost && runtimeHost !== '127.0.0.1' && runtimeHost !== 'localhost' && usingLoopback) {
            merged.connection.host = runtimeHost
          }
        }

        return merged
      },
    },
  ),
)
