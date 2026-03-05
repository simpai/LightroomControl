<script lang="ts">
  import { onMount } from 'svelte'
  import { CONTROL_GROUP_ORDER } from './lib/controlDefinitions'
  import { controllerStore } from './lib/controllerStore'
  import AdjustmentControl from './lib/components/AdjustmentControl.svelte'
  import { doesShortcutMatch } from './lib/shortcut'
  import { toSvelteStore } from './lib/zustandToSvelte'
  import type { ControlGroup } from './lib/types'

  const controller = toSvelteStore(controllerStore)
  let showSettings = false

  const isTypingElement = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) {
      return false
    }

    if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
      return true
    }

    if (target instanceof HTMLInputElement) {
      return ['text', 'number', 'search', 'url', 'email', 'password', 'tel'].includes(target.type)
    }

    return target.isContentEditable
  }

  const focusSelectedCard = () => {
    const state = controllerStore.getState()
    const selected = state.controls[state.selectedControlIndex]
    if (!selected) {
      return
    }
    const element = document.querySelector<HTMLElement>(`[data-control-id="${selected.id}"]`)
    const focusTarget = element?.querySelector<HTMLElement>('input[type="range"], button')
    focusTarget?.focus()
  }

  const handleShortcutForSelectedControl = (event: KeyboardEvent): boolean => {
    const state = controllerStore.getState()
    const selected = state.controls[state.selectedControlIndex]
    if (!selected) {
      return false
    }

    const shortcuts = selected.shortcuts
    if (!shortcuts) {
      return false
    }

    if (doesShortcutMatch(event, shortcuts.smallDecrement)) {
      controllerStore.getState().adjustControlByStep(selected.id, -state.controlStates[selected.id].smallStep)
      return true
    }
    if (doesShortcutMatch(event, shortcuts.smallIncrement)) {
      controllerStore.getState().adjustControlByStep(selected.id, state.controlStates[selected.id].smallStep)
      return true
    }
    if (doesShortcutMatch(event, shortcuts.largeDecrement)) {
      controllerStore.getState().adjustControlByStep(selected.id, -state.controlStates[selected.id].largeStep)
      return true
    }
    if (doesShortcutMatch(event, shortcuts.largeIncrement)) {
      controllerStore.getState().adjustControlByStep(selected.id, state.controlStates[selected.id].largeStep)
      return true
    }
    return false
  }

  const handleGlobalKeydown = (event: KeyboardEvent) => {
    if (isTypingElement(event.target)) {
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      controllerStore.getState().focusPreviousControl()
      queueMicrotask(focusSelectedCard)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      controllerStore.getState().focusNextControl()
      queueMicrotask(focusSelectedCard)
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      controllerStore.getState().adjustSelectedControl(-1, event.shiftKey)
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      controllerStore.getState().adjustSelectedControl(1, event.shiftKey)
      return
    }
    if (event.key === 'PageUp') {
      event.preventDefault()
      void controllerStore.getState().previousPhoto()
      return
    }
    if (event.key === 'PageDown') {
      event.preventDefault()
      void controllerStore.getState().nextPhoto()
      return
    }

    if (handleShortcutForSelectedControl(event)) {
      event.preventDefault()
    }
  }

  const handleWindowFocus = () => {
    controllerStore.getState().requestPreInteractionRefresh()
  }

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      controllerStore.getState().requestPreInteractionRefresh()
    }
  }

  const getControlsForGroup = (group: ControlGroup) => {
    return $controller.controls.filter((control) => control.group === group)
  }

  const handlePortInput = (rawPort: string) => {
    if (!rawPort.trim()) {
      controllerStore.getState().setConnectionPort(null)
      return
    }
    const port = Number(rawPort)
    if (Number.isInteger(port) && port > 0 && port <= 65535) {
      controllerStore.getState().setConnectionPort(port)
    }
  }

  onMount(() => {
    window.addEventListener('keydown', handleGlobalKeydown)
    window.addEventListener('focus', handleWindowFocus)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    const state = controllerStore.getState()
    if (state.connection.port === null) {
      showSettings = true
    }
    if (state.status === 'disconnected' && state.connection.port !== null) {
      void controllerStore.getState().connect()
    }
    return () => {
      window.removeEventListener('keydown', handleGlobalKeydown)
      window.removeEventListener('focus', handleWindowFocus)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  })
</script>

<main class="app-shell">
  <div class="top-bar">
    <h3>Lightroom Remote Controller</h3>
    <button type="button" class="settings-toggle" on:click={() => (showSettings = !showSettings)}>
      {showSettings ? '설정 닫기' : '설정'}
    </button>
  </div>
  {#if showSettings}
    <section class="panel connection-panel">
      <div class="connection-grid">
        <label>
          Host
          <input
            type="text"
            value={$controller.connection.host}
            on:input={(event) =>
              controllerStore
                .getState()
                .setConnectionHost((event.currentTarget as HTMLInputElement).value)}
            placeholder="127.0.0.1"
          />
        </label>
        <label>
          Port
          <input
            type="number"
            value={$controller.connection.port ?? ''}
            min="1"
            max="65535"
            placeholder="8765"
            on:input={(event) => handlePortInput((event.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <div class="action-row">
          {#if $controller.status === 'connected'}
            <button type="button" class="connected" on:click={() => controllerStore.getState().disconnect()}>
              연결됨 (해제)
            </button>
          {:else if $controller.status === 'connecting'}
            <button
              type="button"
              disabled
              on:click={() => controllerStore.getState().connect()}
            >
              연결 중...
            </button>
          {:else}
            <button
              type="button"
              disabled={$controller.connection.port === null}
              on:click={() => controllerStore.getState().connect()}
            >
              Lightroom 연결
            </button>
          {/if}
        </div>
      </div>

      <div class="connection-meta">
        {#if $controller.connectionError}
          <p class="error">연결 오류: {$controller.connectionError}</p>
        {/if}
        <p class="hint">
          키보드: ↑/↓ 컴포넌트 이동, ←/→ 소량 조절, Shift+←/→ 큰값 조절, PgUp/PgDn 이미지 이동
        </p>
      </div>
    </section>
  {/if}
  <section>
  <div>  
    <div class="file-manage">
        <button
          type="button"
          disabled={$controller.status !== 'connected'}
          on:click={() => controllerStore.getState().previousPhoto()}
        >
          이전
        </button>
        <button
          type="button"
          disabled={$controller.status !== 'connected'}
          on:click={() => controllerStore.getState().nextPhoto()}
        >
          다음
        </button>
  </div>  
  </div>  
  </section>

  {#each CONTROL_GROUP_ORDER as group}
    <section class="panel">
      <h4>{group}</h4>
      <div class="control-grid">
        {#each getControlsForGroup(group) as control (control.id)}
          <AdjustmentControl
            control={control}
            runtime={$controller.controlStates[control.id]}
            selected={$controller.controls[$controller.selectedControlIndex]?.id === control.id}
            onSelect={(controlId) => controllerStore.getState().selectControlById(controlId)}
            onSetValue={(controlId, value) => controllerStore.getState().setControlValue(controlId, value)}
            onAdjust={(controlId, delta) => controllerStore.getState().adjustControlByStep(controlId, delta)}
          />
        {/each}
      </div>
    </section>
  {/each}
</main>
