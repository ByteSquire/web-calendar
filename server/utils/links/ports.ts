// The process-wide parts of the calendar links: the reader (Radicale as the link's principal) and
// the limits of the public routes. Tests mock `getLinkReader` and reset the limits.
import type { H3Event } from 'h3'
import { getRequestIP } from 'h3'
import { createAdminLimiter, type AdminLimiter } from '../api/admin-limit'
import { configuredLimit, type LimitName } from '../configured-limits'
import { clientGroupKey, lastForwardedHop } from '../auth/client-address'
import { createLinkReader, type LinkReader } from './reader'

let reader: LinkReader | undefined

/** A year of a busy shared calendar is more than the 4 MiB of the booking reader. */
const LINK_MAX_RESPONSE_BYTES = 16 * 1024 * 1024

export function getLinkReader(): LinkReader {
  reader ??= createLinkReader({
    baseUrl: useRuntimeConfig().radicale.url,
    maxResponseBytes: LINK_MAX_RESPONSE_BYTES,
  })
  return reader
}

/**
 * The limits of the public routes, each a token bucket. The two of the password count wrong
 * passwords only (a right one takes nothing), and refuse every try once they are used up.
 */
export interface LinkLimits {
  /** Wrong passwords per client address: 10 at once, then 6 a minute (NUXT_LIMITS_LINK_PASSWORD_TRIES_PER_ADDRESS_*). */
  attemptsPerAddress: AdminLimiter
  /** Wrong passwords per link from anywhere: 30 at once, then 6 a minute (NUXT_LIMITS_LINK_PASSWORD_TRIES_PER_LINK_*). */
  attemptsPerLink: AdminLimiter
  /** Reads per client address: 120 at once, then 240 a minute (NUXT_LIMITS_LINK_READS_PER_ADDRESS_*). */
  readsPerAddress: AdminLimiter
}

let limits: LinkLimits | undefined

export function getLinkLimits(): LinkLimits {
  limits ??= {
    attemptsPerAddress: bucket(
      'linkPasswordTriesPerAddressBurst',
      'linkPasswordTriesPerAddressPerMinute',
    ),
    attemptsPerLink: bucket('linkPasswordTriesPerLinkBurst', 'linkPasswordTriesPerLinkPerMinute'),
    readsPerAddress: bucket('linkReadsPerAddressBurst', 'linkReadsPerAddressPerMinute'),
  }
  return limits
}

function bucket(burst: LimitName, perMinute: LimitName): AdminLimiter {
  return createAdminLimiter({
    burst: configuredLimit(burst),
    refillPerSec: configuredLimit(perMinute) / 60,
  })
}

export function resetLinkLimits(next?: LinkLimits): void {
  limits = next
}

/**
 * The client as the limits count it: the socket's peer, or, with NUXT_GATEWAY_TRUST_FORWARDED_FOR,
 * the address the reverse proxy appended (the same rule as the throttle of the CalDAV gateway). An
 * IPv6 client counts by its /64.
 */
export function linkClientKey(event: H3Event): string {
  const trust = String(useRuntimeConfig().gateway.trustForwardedFor) === 'true'
  const hop = trust ? lastForwardedHop(event.headers.get('x-forwarded-for')) : null
  return clientGroupKey(hop ?? getRequestIP(event) ?? null)
}
