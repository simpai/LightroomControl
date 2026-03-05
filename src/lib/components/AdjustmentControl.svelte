<script lang="ts">
  import type { AdjustmentControlDefinition, ControlRuntimeState } from '../types'

  export let control: AdjustmentControlDefinition
  export let runtime: ControlRuntimeState
  export let selected: boolean
  export let onSelect: (controlId: string) => void
  export let onSetValue: (controlId: string, value: number) => void
  export let onAdjust: (controlId: string, delta: number) => void

  const precisionDigits = (precision: number): number => {
    if (precision >= 1 || precision <= 0) {
      return 0
    }
    return Math.min(6, Math.ceil(Math.abs(Math.log10(precision))))
  }

  const formatValue = (value: number, precision: number): string => {
    return value.toFixed(precisionDigits(precision))
  }

  const parseInputValue = (raw: string): number => {
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : runtime.value
  }

  const sliderStep = (state: ControlRuntimeState): number => {
    if (state.smallStep > 0) {
      return state.smallStep
    }
    if (state.precision > 0) {
      return state.precision
    }
    return 1
  }

  const selectIfNeeded = (): void => {
    if (!selected) {
      onSelect(control.id)
    }
  }

  const extractBaseKey = (shortcut?: string): string => {
    if (!shortcut) {
      return ''
    }

    const modifiers = new Set(['shift', 'ctrl', 'control', 'alt', 'option', 'meta', 'cmd', 'command'])
    const tokens = shortcut
      .toLowerCase()
      .split('+')
      .map((token) => token.trim())
      .filter(Boolean)
    const keyToken = tokens.find((token) => !modifiers.has(token)) || ''
    return keyToken.slice(0, 1).toUpperCase()
  }

  const decKey = extractBaseKey(control.shortcuts?.smallDecrement)
  const incKey = extractBaseKey(control.shortcuts?.smallIncrement)
</script>

<article
  class="control-card"
  class:selected
  class:disabled={!runtime.available}
  role="group"
  data-control-id={control.id}
  aria-label={runtime.displayLabel}
>
  <div class="slider-row">
    <h3 class="parameter" title={runtime.parameter}>{runtime.displayLabel}</h3>
    <input
      type="range"
      min={runtime.min}
      max={runtime.max}
      step={sliderStep(runtime)}
      value={runtime.value}
      disabled={!runtime.available}
      on:focus={selectIfNeeded}
      on:input={(event) =>
        onSetValue(control.id, parseInputValue((event.currentTarget as HTMLInputElement).value))}
    />
    <div class="value">{formatValue(runtime.value, runtime.precision)}</div>
  </div>

  <div class="button-row compact">
    <div class="shortcut-pair" title="소량 단축키">
      <span>{decKey || '\u00A0'}</span>
      <span>{incKey || '\u00A0'}</span>
    </div>

    <button
      type="button"
      disabled={!runtime.available}
      on:focus={selectIfNeeded}
      on:click={() => {
        selectIfNeeded()
        onAdjust(control.id, -runtime.largeStep)
      }}
      title="큰값 감소"
    >
      --
    </button>

    <button
      type="button"
      disabled={!runtime.available}
      on:focus={selectIfNeeded}
      on:click={() => {
        selectIfNeeded()
        onAdjust(control.id, -runtime.smallStep)
      }}
      title="소량 감소"
    >
      -
    </button>

    <button
      type="button"
      disabled={!runtime.available}
      on:focus={selectIfNeeded}
      on:click={() => {
        selectIfNeeded()
        onSetValue(control.id, runtime.defaultValue)
      }}
      title="기본값 복원"
    >
      R
    </button>

    <button
      type="button"
      disabled={!runtime.available}
      on:focus={selectIfNeeded}
      on:click={() => {
        selectIfNeeded()
        onAdjust(control.id, runtime.smallStep)
      }}
      title="소량 증가"
    >
      +
    </button>

    <button
      type="button"
      disabled={!runtime.available}
      on:focus={selectIfNeeded}
      on:click={() => {
        selectIfNeeded()
        onAdjust(control.id, runtime.largeStep)
      }}
      title="큰값 증가"
    >
      ++
    </button>
  </div>

  {#if runtime.loading}
    <p class="status">동기화 중...</p>
  {:else if runtime.error}
    <p class="status error">{runtime.error}</p>
  {/if}
</article>
