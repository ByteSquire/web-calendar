// @vitest-environment nuxt
// The resources of the edit dialog: a booked resource shows its status and, when the viewer may
// cancel the booking, a button for it (at least 44 px, named after the resource).
import { afterEach, describe, expect, it } from 'vitest'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import ResourceBookingFields from '~/components/ResourceBookingFields.vue'

let app: Awaited<ReturnType<typeof mountSuspended>> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
})

async function mount(booked: { name: string; status?: string; cancellable?: boolean }[]) {
  app = await mountSuspended(ResourceBookingFields, {
    props: { offered: [], modelValue: [], booked },
  })
  return app
}

describe('a booked resource', () => {
  it('shows the status and a cancel button that reports `cancel`', async () => {
    const wrapper = await mount([{ name: 'Room A', status: 'approved', cancellable: true }])
    expect(wrapper.find('[data-booked-resources]').text()).toContain('Room A')
    expect(wrapper.find('[data-booking-status]').text()).toBe('(approved)')
    const button = wrapper.find('button[aria-label="Cancel booking of Room A"]')
    expect(button.exists()).toBe(true)
    expect(button.classes()).toContain('min-h-11')
    await button.trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })

  it("has no cancel button when the booking is not the viewer's to cancel or has ended", async () => {
    const wrapper = await mount([{ name: 'Room A', status: 'cancelled' }])
    expect(wrapper.find('[data-booking-status]').text()).toBe('(cancelled)')
    expect(wrapper.find('button').exists()).toBe(false)
  })
})
