// Reading several calendars for a visible range (design §7: one request per visible calendar, at
// most `concurrency` at once, kept 30 s in memory). The reader never fails as a whole (NFR-4): each
// calendar comes back with its objects (or, for a free/busy share, its busy times) or with its own
// error, and an abort ends the waiting without touching what other callers share or what is cached.
// A read is answered by any cached answer, or any request still running, whose range covers it: a
// wider read ahead (`window`, `background`) makes the next step of the view need no request.
import { DavError, isAbortError } from './errors'
import { createFlights, createLimiter } from './flights'
import type { CalDavClient } from './client'
import type { DavObject, DavRange } from './types'
import { ensureTrailingSlash, toDavPath } from './urls'

export interface ReadCalendar {
  url: string
  /** Let the server expand recurring events into instances. */
  expand: boolean
  /** Ask for the busy times only (a free/busy share, which cannot query its events). */
  freeBusy?: boolean
}

export interface ReadResult {
  /** The `url` of the requested calendar, as passed in. */
  calendarUrl: string
  objects?: DavObject[]
  /** The VFREEBUSY text, for a calendar read with `freeBusy`. */
  freeBusy?: string
  error?: DavError
}

export interface CalendarReaderOptions {
  /** How long a successful answer is reused. Default 30 s. */
  ttlMs?: number
  /** Requests running at once, across all `read` calls. Default 6. */
  concurrency?: number
  /**
   * Days added to both ends of the range. Radicale matches floating and all-day events as if they
   * were UTC, so a wall-clock day can fall just outside the UTC range the viewer asked for; the
   * consumer filters by the true range. Default 1.
   */
  padDays?: number
  /** Clock (tests). */
  now?: () => number
}

export interface ReadOptions {
  signal?: AbortSignal
  /** Ask the server again even when a cached answer covers the range. */
  force?: boolean
  /**
   * The range to ask the server for when nothing covers `range` (it must hold `range`): a wider
   * read is kept and answers later reads inside it. The objects returned are those of the window.
   */
  window?: DavRange
  /** A read ahead: its requests wait behind every queued request that is not one. */
  background?: boolean
}

export interface CalendarReader {
  /** One result per calendar, in the order given. Never rejects because a calendar failed or the signal fired. */
  read(
    calendars: readonly ReadCalendar[],
    range: DavRange,
    options?: ReadOptions,
  ): Promise<ReadResult[]>
  /**
   * True when a live cached answer holds `range` for every calendar: `read` would answer them all
   * without a request. A request still running does not count.
   */
  covers(calendars: readonly ReadCalendar[], range: DavRange): boolean
  /** Forget everything cached or running for a calendar (after the user's own write to it). */
  invalidate(calendarUrl: string): void
  /** Forget everything. */
  clear(): void
}

/** What one request brought: the objects, or the busy times of a free/busy share. */
type Answer = { objects: DavObject[] } | { freeBusy: string }

interface CacheEntry {
  /** What was asked for, padded: `mode` and the range, as milliseconds. */
  mode: string
  start: number
  end: number
  expires: number
  /** Order in which the requests started, so a slow old answer never replaces a newer one. */
  sequence: number
  answer: Answer
}

const DAY_MS = 86_400_000

/** One calendar, whichever way its href is spelled. */
const calendarKey = (url: string) => ensureTrailingSlash(toDavPath(url))

/** Anything that is not a DavError by now is a bug in the client, not in the network. */
function asDavError(error: unknown): DavError {
  if (error instanceof DavError) return error
  if (isAbortError(error))
    return new DavError('aborted', 'the request was aborted', { cause: error })
  const message = error instanceof Error ? error.message : String(error)
  return new DavError('bad-response', `unexpected failure: ${message}`, { cause: error })
}

const modeOf = (calendar: ReadCalendar) =>
  calendar.freeBusy ? 'free-busy' : calendar.expand ? 'expanded' : 'raw'

/** A copy for the caller, so nobody changes what is cached. */
function resultOf(calendarUrl: string, answer: Answer): ReadResult {
  return 'objects' in answer
    ? { calendarUrl, objects: answer.objects.slice() }
    : { calendarUrl, freeBusy: answer.freeBusy }
}

export function createCalendarReader(
  client: Pick<CalDavClient, 'fetchObjects' | 'fetchFreeBusy'>,
  options: CalendarReaderOptions = {},
): CalendarReader {
  const ttlMs = options.ttlMs ?? 30_000
  const padMs = (options.padDays ?? 1) * DAY_MS
  const now = options.now ?? Date.now
  const limiter = createLimiter(options.concurrency ?? 6)
  const flights = createFlights<Answer>()

  /** calendar -> (mode and range) -> answer */
  const cache = new Map<string, Map<string, CacheEntry>>()
  /** calendar -> the requests running for it, by flight key: a covering one is joined. */
  const running = new Map<string, Map<string, { mode: string; start: number; end: number }>>()
  /** Bumped by `invalidate`/`clear`: an answer for an older state is returned but not kept. */
  const generations = new Map<string, number>()
  let epoch = 0
  let sequence = 0

  const generationOf = (calendar: string) => `${epoch}:${generations.get(calendar) ?? 0}`

  function sweep(): void {
    const time = now()
    for (const [calendar, entries] of cache) {
      for (const [key, entry] of entries) if (entry.expires <= time) entries.delete(key)
      if (entries.size === 0) cache.delete(calendar)
    }
  }

  function store(calendar: string, key: string, entry: CacheEntry): void {
    sweep()
    const entries = cache.get(calendar) ?? new Map<string, CacheEntry>()
    const existing = entries.get(key)
    if (existing && existing.sequence > entry.sequence) return
    entries.set(key, entry)
    cache.set(calendar, entries)
  }

  /** The newest live cached answer for `calendar` in `mode` whose range holds `start`..`end`. */
  function covering(key: string, mode: string, start: number, end: number): CacheEntry | null {
    const time = now()
    let best: CacheEntry | null = null
    for (const entry of cache.get(key)?.values() ?? []) {
      if (entry.mode !== mode || entry.expires <= time) continue
      if (entry.start > start || entry.end < end) continue
      if (!best || entry.sequence > best.sequence) best = entry
    }
    return best
  }

  /** The flight key of a running request for `calendar` in `mode` whose range holds the range. */
  function runningCover(key: string, mode: string, start: number, end: number): string | null {
    for (const [flight, item] of running.get(key) ?? []) {
      if (item.mode === mode && item.start <= start && item.end >= end) return flight
    }
    return null
  }

  async function readOne(
    calendar: ReadCalendar,
    padded: DavRange,
    window: DavRange,
    { signal, force = false, background = false }: ReadOptions,
  ): Promise<ReadResult> {
    const calendarUrl = calendar.url
    const key = calendarKey(calendarUrl)
    const mode = modeOf(calendar)
    const start = padded.start.getTime()
    const end = padded.end.getTime()
    try {
      if (signal?.aborted) throw new DavError('aborted', 'the request was aborted')
      if (!force) {
        const hit = covering(key, mode, start, end)
        if (hit) return resultOf(calendarUrl, hit.answer)
      }

      // A request already running for a wider range answers this one too (not when forced).
      const joined = force ? null : runningCover(key, mode, start, end)
      const fetchStart = joined ? start : window.start.getTime()
      const fetchEnd = joined ? end : window.end.getTime()
      const rangeKey = `${mode} ${new Date(fetchStart).toISOString()} ${new Date(fetchEnd).toISOString()}`
      const flightKey = joined ?? `${key}\n${rangeKey}`
      const generation = generationOf(key)
      const started = ++sequence
      const answer = await flights.join(
        flightKey,
        (shared) => {
          const list = running.get(key) ?? new Map()
          list.set(flightKey, { mode, start: fetchStart, end: fetchEnd })
          running.set(key, list)
          const fetched = { start: new Date(fetchStart), end: new Date(fetchEnd) }
          return limiter
            .run(
              async (): Promise<Answer> => {
                const result: Answer = calendar.freeBusy
                  ? {
                      freeBusy: await client.fetchFreeBusy(calendarUrl, fetched, {
                        signal: shared,
                      }),
                    }
                  : {
                      objects: await client.fetchObjects(calendarUrl, fetched, {
                        expand: calendar.expand,
                        signal: shared,
                      }),
                    }
                if (generationOf(key) === generation) {
                  store(key, rangeKey, {
                    mode,
                    start: fetchStart,
                    end: fetchEnd,
                    expires: now() + ttlMs,
                    sequence: started,
                    answer: result,
                  })
                }
                return result
              },
              shared,
              { background },
            )
            .finally(() => {
              const left = running.get(key)
              left?.delete(flightKey)
              if (left?.size === 0) running.delete(key)
            })
        },
        { ...(signal ? { signal } : {}), fresh: force },
      )
      return resultOf(calendarUrl, answer)
    } catch (error) {
      return { calendarUrl, error: asDavError(error) }
    }
  }

  return {
    async read(calendars, range, readOptions = {}) {
      const start = range.start.getTime()
      const end = range.end.getTime()
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
        throw new RangeError('the range needs valid dates and start before end')
      }
      const padded = { start: new Date(start - padMs), end: new Date(end + padMs) }
      const wide = readOptions.window
      const window =
        wide && wide.start.getTime() <= start && wide.end.getTime() >= end
          ? {
              start: new Date(wide.start.getTime() - padMs),
              end: new Date(wide.end.getTime() + padMs),
            }
          : padded
      return Promise.all(
        calendars.map((calendar) => readOne(calendar, padded, window, readOptions)),
      )
    },

    covers(calendars, range) {
      const start = range.start.getTime() - padMs
      const end = range.end.getTime() + padMs
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return false
      return calendars.every(
        (calendar) => covering(calendarKey(calendar.url), modeOf(calendar), start, end) !== null,
      )
    },

    invalidate(calendarUrl) {
      const key = calendarKey(calendarUrl)
      generations.set(key, (generations.get(key) ?? 0) + 1)
      cache.delete(key)
      running.delete(key)
      flights.drop(`${key}\n`)
    },

    clear() {
      epoch++
      cache.clear()
      running.clear()
      flights.drop('')
    },
  }
}
