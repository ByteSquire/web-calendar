// The limits in force: the NUXT_LIMITS_* variables read through the table in server/limits.mjs.
// Plain process.env, no Nitro, so the DB modules and their tests can use it. The start-up check
// refuses an invalid value; should one get past it, the default applies rather than no limit.
import { LIMITS, parseLimit } from '../limits.mjs'

export type LimitName = keyof typeof LIMITS

let cache: Partial<Record<LimitName, number>> = {}

export function configuredLimit(name: LimitName): number {
  const spec = LIMITS[name]
  return (cache[name] ??= parseLimit(spec, process.env[spec.env]) ?? spec.default)
}

/** Forgets the values read so far; for tests that change the environment. */
export function resetConfiguredLimits(): void {
  cache = {}
}
