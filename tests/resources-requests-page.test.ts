// @vitest-environment nuxt
// The page "Resource bookings" in live mode inside a real Nuxt UI app, with a fake API behind
// `useAuthFetch`: everybody who opens it stays on it, also with nothing to decide and no booking
// (the sidebar links it for everybody, so sending that person back felt like a crash).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { clearNuxtState } from '#app'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { UApp } from '#components'
import RequestsPage from '~/pages/resources/requests.vue'
import { useServerConfigState } from '~/composables/useServerConfigState'

type Options = { method?: string; body?: unknown }
const api = vi.hoisted(() => ({
  handler: null as null | ((path: string, options?: Options) => Promise<unknown>),
}))
vi.mock('~/composables/useAuthFetch', () => ({
  useAuthFetch: () => (path: string, options?: Options) => api.handler!(path, options),
}))

const Shell = defineComponent({ render: () => h(UApp, null, { default: () => h(RequestsPage) }) })

let app: Awaited<ReturnType<typeof mountSuspended>>
let replace: ReturnType<typeof vi.fn>
let rights: 'none' | 'read' | 'manage' = 'none'
let requiresApproval = true
let puts: unknown[] = []
let failPut = false
let requests: unknown[] = []
let posts: { path: string; body: unknown }[] = []

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()

beforeEach(() => {
  rights = 'none'
  requiresApproval = true
  puts = []
  failPut = false
  requests = []
  posts = []
  replace = vi.fn(async () => undefined)
  vi.spyOn(useRouter(), 'replace').mockImplementation(replace as never)
  useServerConfigState().value = {
    oidc: { issuer: 'https://idm.example.org/oauth2', clientId: 'x', scope: 'openid' },
    timezone: 'Europe/Berlin',
    demo: false,
  }
  api.handler = async (path, options) => {
    if (path === '/api/me') return { id: 7 }
    if (path === '/api/resources/1/approval' && options?.method === 'PUT') {
      puts.push(options.body)
      if (failPut) throw new Error('down')
      requiresApproval = (options.body as { requiresApproval: boolean }).requiresApproval
      return { resource: { id: 1, name: 'Room 1', requiresApproval }, approved: [] }
    }
    if (path === '/api/resources/requests') return { requests }
    if (path.endsWith('/accept') && options?.method === 'POST') {
      posts.push({ path, body: options.body })
      return {
        booking: { id: 21, status: 'approved' },
        declined: [],
        cancelled: [{ id: 20, requester: { id: 3, username: 'robin', name: 'Robin Park' } }],
      }
    }
    if (path === '/api/resources') {
      return {
        resources:
          rights === 'none' ? [] : [{ id: 1, name: 'Room 1', right: rights, requiresApproval }],
      }
    }
    if (path === '/api/resources/1/bookings') return { bookings: [] }
    throw new Error(`unexpected ${path}`)
  }
})

afterEach(() => {
  app.unmount()
  api.handler = null
  clearNuxtState()
  vi.restoreAllMocks()
})

async function mountPage() {
  app = await mountSuspended(Shell, { attachTo: document.body })
  // mountSuspended itself navigates to '/' while it sets the route up.
  replace.mockClear()
}

describe('the page Resource bookings (live)', () => {
  it('stays for a person who manages nothing and has no booking, and says so', async () => {
    await mountPage()
    await vi.waitFor(() => expect(document.querySelector('[data-mine-none]')).not.toBeNull())
    expect(text(document.querySelector('[data-mine-none]'))).toBe('You have no upcoming bookings.')
    expect(document.querySelector('#requests-heading')).toBeNull()
    expect(replace).not.toHaveBeenCalled()
  })

  it('stays for a person who may only read the resources', async () => {
    rights = 'read'
    await mountPage()
    await vi.waitFor(() => expect(document.querySelector('[data-mine-none]')).not.toBeNull())
    expect(replace).not.toHaveBeenCalled()
  })

  it('shows the requests section to a manager with nothing pending', async () => {
    rights = 'manage'
    await mountPage()
    await vi.waitFor(() => expect(document.querySelector('[data-requests-none]')).not.toBeNull())
    expect(text(document.querySelector('[data-requests-none]'))).toBe(
      'There are no pending requests.',
    )
    expect(replace).not.toHaveBeenCalled()
  })
})

describe('whether bookings need approval (live)', () => {
  const toggle = () =>
    document.querySelector<HTMLButtonElement>('[data-managed-resource] [role="switch"]')

  it('is not offered to a person who does not manage the resource', async () => {
    rights = 'read'
    await mountPage()
    await vi.waitFor(() => expect(document.querySelector('[data-mine-none]')).not.toBeNull())
    expect(document.querySelector('#managed-heading')).toBeNull()
  })

  it('is a labelled switch per managed resource that saves the setting', async () => {
    rights = 'manage'
    await mountPage()
    await vi.waitFor(() => expect(toggle()).not.toBeNull())
    expect(text(document.querySelector('#managed-heading'))).toBe('Resources you manage')
    expect(toggle()!.getAttribute('aria-checked')).toBe('true')
    const label = document.querySelector(`label[for="${toggle()!.id}"]`)
    expect(text(label)).toBe('Bookings of Room 1 need approval')
    toggle()!.click()
    await vi.waitFor(() => expect(toggle()!.getAttribute('aria-checked')).toBe('false'))
    expect(puts).toEqual([{ requiresApproval: false }])
  })

  it('stays as saved and says why when the change fails', async () => {
    rights = 'manage'
    failPut = true
    await mountPage()
    await vi.waitFor(() => expect(toggle()).not.toBeNull())
    toggle()!.click()
    await vi.waitFor(() =>
      expect(text(document.querySelector('[data-managed-resource]'))).toContain(
        'Could not change whether bookings need approval.',
      ),
    )
    expect(toggle()!.getAttribute('aria-checked')).toBe('true')
  })
})

describe('a request over an approved booking (live)', () => {
  it('names the booking it would cancel, and accepting it asks the server to replace it', async () => {
    rights = 'manage'
    requests = [
      {
        bookingId: 21,
        resourceId: 1,
        resourceName: 'Room 1',
        start: '2026-11-05T09:00:00.000Z',
        end: '2026-11-05T10:00:00.000Z',
        requesterName: 'Sam Lee',
        createdAt: '2026-11-01T08:00:00.000Z',
        orphanedAt: null,
        overlappingPendingIds: [],
        overlappingApproved: [
          {
            bookingId: 20,
            start: '2026-11-05T08:30:00.000Z',
            end: '2026-11-05T09:30:00.000Z',
            requesterName: 'Robin Park',
          },
        ],
      },
    ]
    await mountPage()
    await vi.waitFor(() => expect(document.querySelector('[data-clash]')).not.toBeNull())
    expect(text(document.querySelector('[data-clash]'))).toMatch(
      /^Overlaps the approved booking of Robin Park \(.*\)\. Accepting this one cancels it\.$/,
    )
    const accept = [...document.querySelectorAll('[data-request] button')].find((button) =>
      button.getAttribute('aria-label')?.endsWith('instead of the approved booking'),
    ) as HTMLButtonElement
    expect(text(accept)).toBe('Accept instead')
    accept.click()
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({
      path: '/api/resources/1/bookings/21/accept',
      body: { replace: true },
    })
    await vi.waitFor(() => expect(document.body.textContent).toContain('Robin Park at that time'))
  })
})
