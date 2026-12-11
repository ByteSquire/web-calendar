// The limits an operator may tune with NUXT_LIMITS_* variables (README "Limits", design §6). One
// table for the start-up check (validate-config.mjs, which runs before the server and cannot load
// TypeScript) and for the server (server/utils/configured-limits.ts). Every value is a whole
// number with a floor and a ceiling, so no setting can switch a limit off. Limits that guard
// against malformed input (lengths, header and body sizes), the login throttle and the spans the
// browser itself asks for (a link's year view, the availability range) are not here: they stay
// fixed.

/** @typedef {{ env: string, default: number, min: number, max: number }} LimitSpec */

export const LIMITS = /** @type {const} */ ({
  // Bookings of resources (server/db/bookings.ts).
  bookingMaxHours: { env: 'NUXT_LIMITS_BOOKING_MAX_HOURS', default: 24, min: 1, max: 8760 },
  bookingsPerDay: { env: 'NUXT_LIMITS_BOOKINGS_PER_DAY', default: 10, min: 1, max: 1000 },
  bookingLookaheadDays: {
    env: 'NUXT_LIMITS_BOOKING_LOOKAHEAD_DAYS',
    default: 365,
    min: 1,
    max: 3650,
  },
  openBookingsPerUser: {
    env: 'NUXT_LIMITS_OPEN_BOOKINGS_PER_USER',
    default: 50,
    min: 1,
    max: 10000,
  },
  bookingRateBurst: { env: 'NUXT_LIMITS_BOOKING_RATE_BURST', default: 10, min: 1, max: 1000 },
  bookingRatePerMinute: {
    env: 'NUXT_LIMITS_BOOKING_RATE_PER_MINUTE',
    default: 30,
    min: 1,
    max: 6000,
  },
  // Admin routes, per admin (server/utils/api/admin-handler.ts).
  adminRateBurst: { env: 'NUXT_LIMITS_ADMIN_RATE_BURST', default: 20, min: 1, max: 1000 },
  adminRatePerMinute: { env: 'NUXT_LIMITS_ADMIN_RATE_PER_MINUTE', default: 60, min: 1, max: 6000 },
  // Calendar links (server/utils/links).
  linksPerUser: { env: 'NUXT_LIMITS_LINKS_PER_USER', default: 50, min: 1, max: 1000 },
  linksPerCalendar: { env: 'NUXT_LIMITS_LINKS_PER_CALENDAR', default: 50, min: 1, max: 1000 },
  linkReadsPerMaker: { env: 'NUXT_LIMITS_LINK_READS_PER_MAKER', default: 2, min: 1, max: 32 },
  calendarsPerLink: { env: 'NUXT_LIMITS_CALENDARS_PER_LINK', default: 20, min: 1, max: 200 },
  // Wrong link passwords: brute-force protection, so the ceilings are low.
  linkPasswordTriesPerAddressBurst: {
    env: 'NUXT_LIMITS_LINK_PASSWORD_TRIES_PER_ADDRESS_BURST',
    default: 10,
    min: 1,
    max: 100,
  },
  linkPasswordTriesPerAddressPerMinute: {
    env: 'NUXT_LIMITS_LINK_PASSWORD_TRIES_PER_ADDRESS_PER_MINUTE',
    default: 6,
    min: 1,
    max: 60,
  },
  linkPasswordTriesPerLinkBurst: {
    env: 'NUXT_LIMITS_LINK_PASSWORD_TRIES_PER_LINK_BURST',
    default: 30,
    min: 1,
    max: 300,
  },
  linkPasswordTriesPerLinkPerMinute: {
    env: 'NUXT_LIMITS_LINK_PASSWORD_TRIES_PER_LINK_PER_MINUTE',
    default: 6,
    min: 1,
    max: 60,
  },
  linkReadsPerAddressBurst: {
    env: 'NUXT_LIMITS_LINK_READS_PER_ADDRESS_BURST',
    default: 120,
    min: 1,
    max: 10000,
  },
  linkReadsPerAddressPerMinute: {
    env: 'NUXT_LIMITS_LINK_READS_PER_ADDRESS_PER_MINUTE',
    default: 240,
    min: 1,
    max: 60000,
  },
  // What one person, or the organization, may keep.
  categoriesPerUser: { env: 'NUXT_LIMITS_CATEGORIES_PER_USER', default: 200, min: 1, max: 10000 },
  appTokensPerUser: { env: 'NUXT_LIMITS_APP_TOKENS_PER_USER', default: 10, min: 1, max: 100 },
  filtersPerUser: { env: 'NUXT_LIMITS_FILTERS_PER_USER', default: 100, min: 1, max: 10000 },
  calendarPrefsPerUser: {
    env: 'NUXT_LIMITS_CALENDAR_PREFS_PER_USER',
    default: 500,
    min: 1,
    max: 10000,
  },
  viewsPerUser: { env: 'NUXT_LIMITS_VIEWS_PER_USER', default: 100, min: 1, max: 10000 },
  sharedViews: { env: 'NUXT_LIMITS_SHARED_VIEWS', default: 100, min: 1, max: 10000 },
  calendarsPerView: { env: 'NUXT_LIMITS_CALENDARS_PER_VIEW', default: 200, min: 1, max: 1000 },
  subscriptionsPerUser: {
    env: 'NUXT_LIMITS_SUBSCRIPTIONS_PER_USER',
    default: 50,
    min: 1,
    max: 1000,
  },
  rulesPerCalendar: { env: 'NUXT_LIMITS_RULES_PER_CALENDAR', default: 200, min: 1, max: 1000 },
  organizationCalendars: {
    env: 'NUXT_LIMITS_ORGANIZATION_CALENDARS',
    default: 200,
    min: 1,
    max: 10000,
  },
  // Groups (server/utils/groups), app and imported together.
  groups: { env: 'NUXT_LIMITS_GROUPS', default: 200, min: 1, max: 10000 },
  membersPerGroup: { env: 'NUXT_LIMITS_MEMBERS_PER_GROUP', default: 500, min: 1, max: 5000 },
  calendarsPerGroup: { env: 'NUXT_LIMITS_CALENDARS_PER_GROUP', default: 50, min: 1, max: 1000 },
  sharesPerGroupCalendar: {
    env: 'NUXT_LIMITS_SHARES_PER_GROUP_CALENDAR',
    default: 100,
    min: 1,
    max: 1000,
  },
  // The iCal proxy's cache (server/utils/ical-proxy/cache.ts).
  icalCacheEntries: { env: 'NUXT_LIMITS_ICAL_CACHE_ENTRIES', default: 200, min: 1, max: 100000 },
  icalCacheMegabytes: { env: 'NUXT_LIMITS_ICAL_CACHE_MB', default: 64, min: 1, max: 4096 },
  icalFetchesPerUser: { env: 'NUXT_LIMITS_ICAL_FETCHES_PER_USER', default: 4, min: 1, max: 64 },
})

/**
 * The value of an environment variable for `spec`: the default when it is unset, the whole number
 * when it is one from `min` to `max`, and null otherwise (an empty value included).
 * @param {LimitSpec} spec
 * @param {string | undefined} raw
 * @returns {number | null}
 */
export function parseLimit(spec, raw) {
  if (raw === undefined) return spec.default
  const text = raw.trim()
  const value = /^\d{1,15}$/.test(text) ? Number(text) : Number.NaN
  return Number.isSafeInteger(value) && value >= spec.min && value <= spec.max ? value : null
}
