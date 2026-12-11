// Calendar links in the browser: the shapes of /api/calendar-links (the caller's own links, in
// Settings) and /api/admin/access/**/links (the links to a calendar of the access page), the address
// of a link and how a refusal is worded. The page a visitor opens is app/pages/link/[slug].vue.
import { ACCESS_LEVELS, type AccessPermission } from '~/utils/admin/access'
import { N_, t } from '~/utils/i18n'
import { describeError, fieldProblems, parseApiError } from '~/utils/settings/api-errors'

export const MIN_LINK_PASSWORD_LENGTH = 8
export const MAX_LINK_PASSWORD_LENGTH = 200
export const MAX_LINK_LABEL_LENGTH = 100
/**
 * The server's defaults (NUXT_LIMITS_LINKS_PER_USER, NUXT_LIMITS_LINKS_PER_CALENDAR): links a
 * person can have, and a calendar. A refusal names the limit in force; these are for one that does not.
 */
export const MAX_LINKS_PER_PERSON = 50
export const MAX_LINKS_PER_CALENDAR = 50
/** The server's default (NUXT_LIMITS_CALENDARS_PER_LINK): calendars of a view a view link shows. */
export const MAX_CALENDARS_PER_LINK = 20

/** A link shows what a share at the same level shows; links cannot write. */
export type LinkLevel = Exclude<AccessPermission, 'write'>

export const LINK_LEVELS = ACCESS_LEVELS.filter(
  (level): level is (typeof ACCESS_LEVELS)[number] & { value: LinkLevel } =>
    level.value !== 'write',
)

export interface CalendarLinkItem {
  id: number
  label: string
  calendarName: string
  calendarColor: string | null
  /** The calendar of the access page, when the link is to one. */
  calendarId: number | null
  /** The view of a view link (then `calendarName` is the view's name); null for one calendar. */
  viewId: number | null
  /** For a view link in its maker's list: the calendars admins took out of it. */
  excluded?: string[]
  level: LinkLevel
  /** `maker`: reads as the person who made it (Settings); `owner`: as the calendar's owner. */
  readsAs: 'maker' | 'owner'
  maker: string
  createdAt: string
  lastUsedAt: string | null
  /** The random part of the address; null when the server cannot show it (make a new link). */
  slug: string | null
}

/** Where the links of a list are: one calendar's (admins) or the caller's own. */
export interface LinkEndpoints {
  list: string
  create: string
  item: (id: number) => string
  reveal: (id: number) => string
}

/** On the access page: takes the page's calendar out of a view link (the link stays). */
export function viewLinkCalendarEndpoint(calendarId: number, linkId: number): string {
  return `/api/admin/access/calendars/${calendarId}/links/${linkId}`
}

export function linkEndpoints(calendarId?: number): LinkEndpoints {
  if (calendarId === undefined) {
    return {
      list: '/api/calendar-links',
      create: '/api/calendar-links',
      item: (id) => `/api/calendar-links/${id}`,
      reveal: (id) => `/api/calendar-links/${id}/reveal`,
    }
  }
  return {
    list: `/api/admin/access/calendars/${calendarId}/links`,
    create: `/api/admin/access/calendars/${calendarId}/links`,
    item: (id) => `/api/admin/access/links/${id}`,
    reveal: (id) => `/api/admin/access/links/${id}/reveal`,
  }
}

/** The address a visitor opens: the page of the link on this server. */
export function calendarLinkAddress(origin: string, slug: string): string {
  return `${origin.replace(/\/+$/, '')}/link/${slug}`
}

export function validateLinkPassword(value: string): string | undefined {
  if (value.length < MIN_LINK_PASSWORD_LENGTH) {
    return t('Choose a password of at least {min} characters.', { min: MIN_LINK_PASSWORD_LENGTH })
  }
  if (value.length > MAX_LINK_PASSWORD_LENGTH) {
    return t('The password can have at most {max} characters.', { max: MAX_LINK_PASSWORD_LENGTH })
  }
  return undefined
}

export function validateLinkLabel(value: string): string | undefined {
  if (value.trim().length > MAX_LINK_LABEL_LENGTH) {
    return t('The label can have at most {max} characters.', { max: MAX_LINK_LABEL_LENGTH })
  }
  return undefined
}

const LINK_FIELDS = {
  calendarHref: N_('The calendar'),
  viewId: N_('The view'),
  label: N_('The label'),
  level: N_('The access level'),
  password: N_('The password'),
}

export interface LinkFailure {
  byField: Record<string, string>
  alert?: string
}

/**
 * Why a link was not created. The server's own sentences are English, so each refusal it names by
 * a code is worded here.
 */
export function describeLinkCreateError(error: unknown): LinkFailure {
  const info = parseApiError(error)
  if (info.kind === 'validation') {
    const { byField, other } = fieldProblems(info, LINK_FIELDS)
    return {
      byField,
      ...(other.length > 0
        ? { alert: t('The link was not created: {problems}.', { problems: other.join('; ') }) }
        : {}),
    }
  }
  if (info.kind === 'conflict') {
    if (info.code === 'limit_reached') {
      const max = info.max ?? MAX_LINKS_PER_PERSON
      return { byField: {}, alert: t('You can have at most {max} calendar links.', { max }) }
    }
    if (info.code === 'calendar_limit_reached') {
      const max = info.max ?? MAX_LINKS_PER_CALENDAR
      return { byField: {}, alert: t('A calendar can have at most {max} links.', { max }) }
    }
    if (info.code === 'no_collection') {
      return { byField: {}, alert: t('The calendar server no longer has this calendar.') }
    }
    if (info.code === 'busy') {
      return { byField: {}, alert: t('The server is busy. Try again in a moment.') }
    }
    return { byField: {}, alert: t('The link was not created.') }
  }
  return { byField: {}, alert: describeError(error, N_('create the link')) }
}

/** Why a password was not shown: the server cannot show it, the link is gone, or another problem. */
export type RevealFailure =
  { kind: 'not_available' } | { kind: 'gone' } | { kind: 'other'; message: string }

export function describeRevealError(error: unknown): RevealFailure {
  const info = parseApiError(error)
  if (info.kind === 'not-found') return { kind: 'gone' }
  if (info.kind === 'conflict' && info.code === 'not_available') return { kind: 'not_available' }
  return { kind: 'other', message: describeError(error, N_('show the password')) }
}
