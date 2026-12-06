// Grouping the split view's rows (FR-6): each person picks what the calendars are grouped by:
// nothing, their kind, their owner, or the views that hold them. Pure functions without Vue;
// SplitView.vue works out the groups and SplitTimeline.vue draws them as FullCalendar's resource
// groups (headings that fold away). A calendar in several views is a row under each of them, so a
// view's group is complete, as the view is; FullCalendar needs a row id of its own for each copy,
// which `copyId` makes and `originalId` undoes.
import type { Calendar, CalendarView } from '../../shared/types/calendar'
import { N_, t, tv } from './i18n'

export const SPLIT_GROUPINGS = ['none', 'kind', 'owner', 'view'] as const
export type SplitGrouping = (typeof SPLIT_GROUPINGS)[number]

export const SPLIT_GROUPING_LABELS: Record<SplitGrouping, string> = {
  none: N_('No groups'),
  kind: N_('By kind'),
  owner: N_('By owner'),
  view: N_('By view'),
}

export function isSplitGrouping(value: unknown): value is SplitGrouping {
  return typeof value === 'string' && (SPLIT_GROUPINGS as readonly string[]).includes(value)
}

/** One heading a calendar is shown under. */
export interface BandGroup {
  /** Tells the groups apart (two views may have the same name). */
  key: string
  label: string
  /** Where the group comes among the others. */
  order: number
}

const KINDS = ['mine', 'groups', 'shared', 'subscriptions', 'accounts', 'resources'] as const
type CalendarKind = (typeof KINDS)[number]

const KIND_LABELS: Record<CalendarKind, string> = {
  mine: N_('Mine'),
  groups: N_('Groups'),
  shared: N_('Shared with me'),
  subscriptions: N_('Subscriptions'),
  accounts: N_('Other accounts'),
  resources: N_('Resources'),
}

/** What kind of calendar it is, as the person sees it. */
export function calendarKind(calendar: Calendar): CalendarKind {
  if (calendar.type === 'resource') return 'resources'
  if (calendar.type === 'ical') return 'subscriptions'
  if (calendar.id.startsWith('ext:')) return 'accounts'
  if (calendar.manage?.kind === 'own') return 'mine'
  // A person's calendar names its owner; a group's calendar names none.
  if (calendar.manage?.kind === 'group' || !calendar.ownerName) return 'groups'
  return 'shared'
}

const kindGroup = (kind: CalendarKind): BandGroup => ({
  key: `kind:${kind}`,
  label: tv(KIND_LABELS[kind]),
  order: KINDS.indexOf(kind),
})

export interface GroupingContext {
  /** The views in the sidebar's order. */
  views: readonly CalendarView[]
  /** Views hidden from the sidebar are no group either. */
  isViewHidden: (id: string) => boolean
}

/**
 * The groups each calendar is shown under, by calendar id; null for no grouping. By kind and by
 * owner a calendar is under one group; by view under every view that holds it (in the sidebar's
 * order), or under "Not in a view". By owner, the person's own calendars come first, then the other
 * people's in alphabetical order, then the calendars without an owner by their kind.
 */
export function bandGroups(
  grouping: SplitGrouping,
  calendars: readonly Calendar[],
  context: GroupingContext,
): Map<string, BandGroup[]> | null {
  if (grouping === 'none') return null
  const groups = new Map<string, BandGroup[]>()
  if (grouping === 'kind') {
    for (const calendar of calendars) groups.set(calendar.id, [kindGroup(calendarKind(calendar))])
    return groups
  }
  if (grouping === 'owner') {
    const others = [
      ...new Set(
        calendars
          .filter((calendar) => calendarKind(calendar) === 'shared')
          .map((calendar) => calendar.ownerName!),
      ),
    ].sort((a, b) => a.localeCompare(b))
    for (const calendar of calendars) {
      const kind = calendarKind(calendar)
      const group: BandGroup =
        kind === 'mine'
          ? { key: 'owner:me', label: calendar.ownerName ?? tv(KIND_LABELS.mine), order: 0 }
          : kind === 'shared'
            ? {
                key: `owner:${calendar.ownerName}`,
                label: calendar.ownerName!,
                order: 1 + others.indexOf(calendar.ownerName!),
              }
            : { ...kindGroup(kind), order: 1 + others.length + KINDS.indexOf(kind) }
      groups.set(calendar.id, [group])
    }
    return groups
  }
  const views = context.views.filter((view) => !context.isViewHidden(view.id))
  for (const calendar of calendars) {
    const holding = views.flatMap((view, index) =>
      view.calendarIds.includes(calendar.id)
        ? [{ key: `view:${view.id}`, label: view.name, order: index }]
        : [],
    )
    groups.set(
      calendar.id,
      holding.length > 0
        ? holding
        : [{ key: 'view:none', label: t('Not in a view'), order: views.length }],
    )
  }
  return groups
}

const COPY = '\u0000'

/** The id of a row or an entry shown under `group` when its calendar is under several. */
export function copyId(id: string, group: BandGroup): string {
  return `${id}${COPY}${group.key}`
}

/** The calendar's or the event's own id, for one of its copies too. */
export function originalId(id: string): string {
  const at = id.indexOf(COPY)
  return at === -1 ? id : id.slice(0, at)
}

/** The value FullCalendar groups by: sorts as the groups should come, and names the group. */
export function groupValue(group: BandGroup): string {
  return `${String(group.order).padStart(4, '0')}:${group.label}`
}

/** The heading of a group from its `groupValue`. */
export function groupLabel(value: string): string {
  return value.replace(/^\d{4}:/, '')
}
