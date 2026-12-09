import { afterEach, describe, expect, it, vi } from 'vitest'
import { LIMITS } from '../../server/limits.mjs'
import { configuredLimit, resetConfiguredLimits } from '../../server/utils/configured-limits'
import { configuredBookingLimits, DEFAULT_BOOKING_LIMITS } from '../../server/db/bookings'

afterEach(() => {
  vi.unstubAllEnvs()
  resetConfiguredLimits()
})

describe('configuredLimit', () => {
  it('is the default when the variable is unset', () => {
    for (const [name, spec] of Object.entries(LIMITS)) {
      expect(configuredLimit(name as keyof typeof LIMITS)).toBe(spec.default)
    }
  })

  it('takes a valid value from the environment', () => {
    vi.stubEnv('NUXT_LIMITS_VIEWS_PER_USER', ' 250 ')
    expect(configuredLimit('viewsPerUser')).toBe(250)
  })

  it('keeps the default for a value the start-up check would refuse, never lifting the limit', () => {
    for (const bad of ['', '0', '10001', '-5', '1.5', 'abc', 'Infinity']) {
      vi.stubEnv('NUXT_LIMITS_VIEWS_PER_USER', bad)
      resetConfiguredLimits()
      expect(configuredLimit('viewsPerUser')).toBe(LIMITS.viewsPerUser.default)
    }
  })

  it('reads the environment once until reset', () => {
    expect(configuredLimit('linksPerUser')).toBe(50)
    vi.stubEnv('NUXT_LIMITS_LINKS_PER_USER', '7')
    expect(configuredLimit('linksPerUser')).toBe(50)
    resetConfiguredLimits()
    expect(configuredLimit('linksPerUser')).toBe(7)
  })
})

describe('configuredBookingLimits', () => {
  it('equals the defaults when nothing is set', () => {
    expect(configuredBookingLimits()).toEqual(DEFAULT_BOOKING_LIMITS)
    expect(DEFAULT_BOOKING_LIMITS.maxDurationMs).toBe(24 * 3_600_000)
  })

  it('turns hours and days into milliseconds', () => {
    vi.stubEnv('NUXT_LIMITS_BOOKING_MAX_HOURS', '72')
    vi.stubEnv('NUXT_LIMITS_BOOKING_LOOKAHEAD_DAYS', '30')
    vi.stubEnv('NUXT_LIMITS_BOOKINGS_PER_DAY', '3')
    vi.stubEnv('NUXT_LIMITS_OPEN_BOOKINGS_PER_USER', '9')
    expect(configuredBookingLimits()).toEqual({
      maxDurationMs: 72 * 3_600_000,
      maxLookaheadMs: 30 * 86_400_000,
      maxPerRequesterPerDay: 3,
      maxLivePerRequester: 9,
    })
  })
})
