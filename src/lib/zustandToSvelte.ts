import { readable, type Readable } from 'svelte/store'
import type { StoreApi } from 'zustand/vanilla'

export const toSvelteStore = <T>(store: StoreApi<T>): Readable<T> => {
  return readable(store.getState(), (set) => {
    const unsubscribe = store.subscribe((nextState) => set(nextState))
    return unsubscribe
  })
}
