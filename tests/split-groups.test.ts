import { describe, expect, it } from 'vitest'
import {
  bandGroups,
  calendarKind,
  copyId,
  groupLabel,
  groupValue,
  isSplitGrouping,
  originalId,
  type BandGroup,
} from '../app/utils/split-groups'
import { groupTimelineData, toTimelineData } from '../app/utils/split-view'
import type { Calendar, CalendarEvent, CalendarView } from '../shared/types/calendar'

function cal(id: string, extra: Partial<Calendar> = {}): Calendar {
  return { id, name: id, type: 'caldav', color: '#1d4ed8', defaultVisible: true, ...extra }
}

const mine = cal('dav:/me/', { manage: { kind: 'own' }, ownerName: 'Alex Doe' })
const team = cal('dav:/team/', { manage: { kind: 'group', groupId: 1, calendarId: 2 } })
const groupShared = cal('dav:/staff/')
const robin = cal('dav:/robin/', { ownerName: 'Robin Park' })
const bea = cal('dav:/bea/', { ownerName: 'Bea Lund' })
const holidays = cal('ics:1', { type: 'ical' })
const external = cal('ext:1:https://example.org/cal/')
const room = cal('dav:/room/', { type: 'resource', resourceType: 'room' })
const all = [mine, team, groupShared, robin, bea, holidays, external, room]

function view(id: string, name: string, calendarIds: string[]): CalendarView {
  return { id, name, icon: 'calendar', calendarIds, isAdmin: false }
}

const none = { views: [], isViewHidden: () => false }
const labels = (groups: Map<string, BandGroup[]> | null, id: string) =>
  groups?.get(id)?.map((group) => group.label)

describe('the grouping choice', () => {
  it('accepts only the known groupings', () => {
    expect(isSplitGrouping('view')).toBe(true)
    expect(isSplitGrouping('none')).toBe(true)
    expect(isSplitGrouping('colour')).toBe(false)
    expect(isSplitGrouping(undefined)).toBe(false)
  })

  it('makes no groups for no grouping', () => {
    expect(bandGroups('none', all, none)).toBeNull()
  })
})

describe('by kind', () => {
  it('tells the kinds of calendars apart', () => {
    expect(all.map(calendarKind)).toEqual([
      'mine',
      'groups',
      'groups',
      'shared',
      'shared',
      'subscriptions',
      'accounts',
      'resources',
    ])
  })

  it('puts each calendar under its kind, in a fixed order of kinds', () => {
    const groups = bandGroups('kind', all, none)!
    expect(labels(groups, mine.id)).toEqual(['Mine'])
    expect(labels(groups, robin.id)).toEqual(['Shared with me'])
    expect(labels(groups, room.id)).toEqual(['Resources'])
    const order = (id: string) => groups.get(id)![0]!.order
    expect(order(mine.id)).toBeLessThan(order(team.id))
    expect(order(team.id)).toBeLessThan(order(robin.id))
    expect(order(holidays.id)).toBeLessThan(order(external.id))
    expect(order(external.id)).toBeLessThan(order(room.id))
  })
})

describe('by owner', () => {
  it('puts the own calendars first, then the people in alphabetical order, then the rest by kind', () => {
    const groups = bandGroups('owner', all, none)!
    expect(labels(groups, mine.id)).toEqual(['Alex Doe'])
    expect(labels(groups, bea.id)).toEqual(['Bea Lund'])
    expect(labels(groups, robin.id)).toEqual(['Robin Park'])
    expect(labels(groups, team.id)).toEqual(['Groups'])
    const order = (id: string) => groups.get(id)![0]!.order
    const orders = [mine, bea, robin, team, holidays, external, room].map((c) => order(c.id))
    orders.slice(1).forEach((next, index) => expect(next).toBeGreaterThan(orders[index]!))
  })

  it('names the own group "Mine" when the own calendar names no owner', () => {
    const groups = bandGroups('owner', [cal('dav:/x/', { manage: { kind: 'own' } })], none)!
    expect(labels(groups, 'dav:/x/')).toEqual(['Mine'])
  })
})

describe('by view', () => {
  const views = [
    view('v1', 'My week', [mine.id, team.id]),
    view('v2', 'Team', [team.id, robin.id]),
    view('v3', 'Hidden one', [bea.id]),
  ]
  const context = { views, isViewHidden: (id: string) => id === 'v3' }

  it('puts a calendar under every view that holds it, in the sidebar order', () => {
    const groups = bandGroups('view', all, context)!
    expect(labels(groups, team.id)).toEqual(['My week', 'Team'])
    expect(groups.get(team.id)!.map((group) => group.order)).toEqual([0, 1])
    expect(labels(groups, mine.id)).toEqual(['My week'])
  })

  it('puts a calendar in no shown view under "Not in a view", after the views', () => {
    const groups = bandGroups('view', all, context)!
    expect(labels(groups, bea.id)).toEqual(['Not in a view'])
    expect(labels(groups, room.id)).toEqual(['Not in a view'])
    expect(groups.get(room.id)![0]!.order).toBe(2)
  })

  it('tells apart two views of the same name', () => {
    const twins = [view('a', 'Same', [mine.id]), view('b', 'Same', [mine.id])]
    const groups = bandGroups('view', [mine], { views: twins, isViewHidden: () => false })!
    const keys = groups.get(mine.id)!.map((group) => group.key)
    expect(new Set(keys).size).toBe(2)
  })
})

describe('copies and group values', () => {
  const group: BandGroup = { key: 'view:v1', label: 'My week', order: 3 }

  it('finds the original id of a copy, and leaves an id that is no copy alone', () => {
    expect(originalId(copyId('dav:/me/', group))).toBe('dav:/me/')
    expect(originalId('dav:/me/')).toBe('dav:/me/')
  })

  it('sorts groups by their order, also past ten, and shows the label alone', () => {
    const values = [12, 2, 0].map((order) => groupValue({ ...group, order }))
    expect([...values].sort()).toEqual([values[2], values[1], values[0]])
    expect(groupLabel(groupValue(group))).toBe('My week')
    expect(groupLabel(groupValue({ ...group, label: '0001:odd' }))).toBe('0001:odd')
  })
})

describe('grouped timeline data', () => {
  const event: CalendarEvent = {
    id: 'e1',
    uid: 'e1',
    calendarId: team.id,
    title: 'Planning',
    start: '2026-10-28T10:00:00',
    end: '2026-10-28T11:00:00',
    allDay: false,
    status: 'confirmed',
    categoryIds: [],
  }
  const data = toTimelineData(
    [
      { calendar: mine, events: [] },
      { calendar: team, events: [event] },
      { calendar: robin, events: [] },
    ],
    'light',
  )

  it('changes nothing without groups', () => {
    expect(groupTimelineData(data, null)).toBe(data)
  })

  it('repeats a calendar under several groups with its entries, as copies of their own', () => {
    const groups = bandGroups('view', [mine, team, robin], {
      views: [view('v1', 'A', [mine.id, team.id]), view('v2', 'B', [team.id])],
      isViewHidden: () => false,
    })!
    const grouped = groupTimelineData(data, groups)
    const teamRows = grouped.resources.filter((row) => originalId(row.id) === team.id)
    expect(teamRows).toHaveLength(2)
    expect(new Set(teamRows.map((row) => row.id)).size).toBe(2)
    expect(teamRows.map((row) => groupLabel(row.extendedProps.group!))).toEqual(['A', 'B'])
    expect(grouped.events).toHaveLength(2)
    expect(grouped.events.map((entry) => entry.resourceId).sort()).toEqual(
      teamRows.map((row) => row.id).sort(),
    )
    expect(new Set(grouped.events.map((entry) => originalId(entry.id)))).toEqual(new Set(['e1']))
    // A calendar under one group keeps its own id.
    expect(grouped.resources.find((row) => row.id === mine.id)).toBeDefined()
    expect(grouped.resources.find((row) => row.id === robin.id)?.extendedProps.group).toMatch(
      /Not in a view$/,
    )
  })

  it('keeps a row the groups leave out, without a heading', () => {
    const grouped = groupTimelineData(
      data,
      new Map([[mine.id, [{ key: 'k', label: 'K', order: 0 }]]]),
    )
    expect(grouped.resources.map((row) => row.id)).toEqual([mine.id, team.id, robin.id])
    expect(grouped.resources[1]!.extendedProps.group).toBeUndefined()
  })
})
