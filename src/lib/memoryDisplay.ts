export const MEMORY_REFRESH_INTERVAL_MS = 3 * 60 * 1000

export function memoryMegabytes(bytes: number): number {
  return Math.round(bytes / (1024 * 1024))
}
