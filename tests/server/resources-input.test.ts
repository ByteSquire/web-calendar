// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { shortGroupNames } from '../../server/utils/resources/caller'
import {
  parseBookingInput,
  parseResourceAcl,
  parseResourceCreate,
  parseResourceUpdate,
} from '../../server/utils/resources/input'

const UUID = '3f2b8c1e-8a7d-4c1b-9d55-0a1b2c3d4e5f'

describe('parseBookingInput', () => {
  const ok = {
    startAt: '2026-11-05T09:00:00Z',
    endAt: '2026-11-05T10:00:00+01:00',
    eventCalendarPath: '/caldav/sub-1/work/',
    eventUid: 'abc',
  }

  it('accepts a slot with the stored path of its calendar', () => {
    expect(parseBookingInput({ ...ok, endAt: '2026-11-05T10:00:00Z' }, 3)).toEqual({
      ok: true,
      value: {
        resourceId: 3,
        startAt: ok.startAt,
        endAt: '2026-11-05T10:00:00Z',
        eventCalendarPath: '/sub-1/work/',
        eventUid: 'abc',
      },
    })
  })

  it.each([
    ['with its slash', '/caldav/sub-1/cal%20a/', '/sub-1/cal a/'],
    ['without it', '/caldav/sub-1/cal', '/sub-1/cal/'],
    ['a share by user', '/caldav/sub-1/shared-12/', '/sub-1/shared-12/'],
    ['a share by group', '/caldav/sub-1/shared-12-staff', '/sub-1/shared-12-staff/'],
  ])('turns the public path of the calendar into the stored one, %s', (_name, given, stored) => {
    const parsed = parseBookingInput(
      { ...ok, endAt: '2026-11-05T10:00:00Z', eventCalendarPath: given },
      3,
    )
    expect(parsed.ok && parsed.value.eventCalendarPath).toBe(stored)
  })

  it.each([
    ['not an object', 'x'],
    ['a date without a zone', { ...ok, startAt: '2026-11-05T09:00:00' }],
    ['an end before the start', { ...ok, endAt: '2026-11-05T07:00:00Z' }],
    ['no uid', { ...ok, eventUid: ' ' }],
    ['no calendar path', { ...ok, eventCalendarPath: undefined }],
    ['a calendar path that is null', { ...ok, eventCalendarPath: null }],
    ['a calendar path that is empty', { ...ok, eventCalendarPath: ' ' }],
    ['only a calendar id', { ...ok, eventCalendarPath: undefined, eventCalendarId: 3 }],
    ['a calendar path that is not a string', { ...ok, eventCalendarPath: 5 }],
    ['a calendar path outside /caldav/', { ...ok, eventCalendarPath: '/dav/sub-1/cal/' }],
    ['the home of a user as the calendar path', { ...ok, eventCalendarPath: '/caldav/sub-1/' }],
    ['a calendar path in a deeper place', { ...ok, eventCalendarPath: '/caldav/a/b/c.ics' }],
    ['a calendar path with a dot segment', { ...ok, eventCalendarPath: '/caldav/a/../b/' }],
    ['a calendar path with a query', { ...ok, eventCalendarPath: '/caldav/a/b/?x=1' }],
    [
      'a calendar path that is a full URL',
      { ...ok, eventCalendarPath: 'https://x.test/caldav/a/b/' },
    ],
  ])('refuses %s', (_name, body) => {
    expect(parseBookingInput(body, 3).ok).toBe(false)
  })

  it('ignores a calendar id next to the path', () => {
    const parsed = parseBookingInput({ ...ok, eventCalendarId: 3 }, 3)
    expect(parsed.ok && parsed.value).not.toHaveProperty('eventCalendarId')
  })
})

describe('resource bodies', () => {
  it('validates a new resource', () => {
    expect(parseResourceCreate({ name: ' Room ', type: 'room', capacity: 6 })).toEqual({
      ok: true,
      value: {
        name: 'Room',
        type: 'room',
        capacity: 6,
        location: null,
        description: null,
        requiresApproval: true,
      },
    })
    expect(
      parseResourceCreate({ name: 'Van', type: 'car', requiresApproval: false }),
    ).toMatchObject({ ok: true, value: { requiresApproval: false } })
    expect(parseResourceCreate({ name: 'Van', type: 'car', requiresApproval: 'no' }).ok).toBe(false)
    expect(parseResourceCreate({ name: '', type: 'boat' }).ok).toBe(false)
    expect(parseResourceCreate({ name: 'x', type: 'car', capacity: 0 }).ok).toBe(false)
  })

  it('needs something to change and keeps omitted fields out', () => {
    expect(parseResourceUpdate({}).ok).toBe(false)
    expect(parseResourceUpdate({ location: null, active: false })).toEqual({
      ok: true,
      value: { location: null, active: false },
    })
  })
})

describe('parseResourceAcl', () => {
  it('accepts read, book and manage for users, groups and authenticated', () => {
    const parsed = parseResourceAcl({
      rules: [
        { principalType: 'user', principal: UUID.toUpperCase(), right: 'manage' },
        { principalType: 'group', principal: 'Facility_Team', right: 'book' },
        { principalType: 'authenticated', right: 'read' },
      ],
    })
    // A user id is kept as it is: Radicale and the identity provider tell `Ab` and `ab` apart.
    expect(parsed).toEqual({
      ok: true,
      value: [
        { principalType: 'user', principal: UUID.toUpperCase(), right: 'manage' },
        { principalType: 'group', principal: 'Facility_Team', right: 'book' },
        { principalType: 'authenticated', principal: null, right: 'read' },
      ],
    })
  })

  it.each([
    ['write', { principalType: 'authenticated', right: 'write' }],
    ['admin', { principalType: 'authenticated', right: 'admin' }],
    ['public', { principalType: 'public', right: 'read' }],
    ['a user id with a space', { principalType: 'user', principal: 'al ice', right: 'read' }],
    ['a user id with a slash', { principalType: 'user', principal: 'a/b', right: 'read' }],
    ['a user id with a leading dot', { principalType: 'user', principal: '.x', right: 'read' }],
    ['a group with a slash', { principalType: 'group', principal: 'a/b', right: 'read' }],
    [
      'authenticated with a principal',
      { principalType: 'authenticated', principal: 'x', right: 'read' },
    ],
  ])('refuses %s', (_name, rule) => {
    expect(parseResourceAcl({ rules: [rule] }).ok).toBe(false)
  })

  it('refuses a body without a list', () => {
    expect(parseResourceAcl({}).ok).toBe(false)
  })
})

describe('shortGroupNames', () => {
  it('strips the domain, drops what is no group name and sorts', () => {
    expect(shortGroupNames(['b@idm.example', 'a', 'bad name', 'a@other', ''])).toEqual(['a', 'b'])
  })
})
