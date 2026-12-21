import { useSyncExternalStore } from 'react'
import { currentMemoryProfile, subscribeMemoryProfile } from './memoryBudget'

/** Reactive read of the process-local memory profile; budgets themselves still read at use time. */
export function useMemoryProfile() {
  return useSyncExternalStore(subscribeMemoryProfile, currentMemoryProfile, currentMemoryProfile)
}
