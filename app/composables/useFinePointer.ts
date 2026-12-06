import { onBeforeUnmount, onMounted, ref } from 'vue'

/** A mouse, a trackpad or a pen that hovers: where dragging an event is offered (FR-36). */
const FINE_POINTER = '(hover: hover) and (pointer: fine)'

/** Reactive "the main pointer is fine and hovers", like a desktop's mouse. */
export function useFinePointer() {
  const fine = ref(typeof window !== 'undefined' && window.matchMedia(FINE_POINTER).matches)
  let query: MediaQueryList | undefined
  const update = (event: MediaQueryListEvent) => {
    fine.value = event.matches
  }
  onMounted(() => {
    query = window.matchMedia(FINE_POINTER)
    fine.value = query.matches
    query.addEventListener('change', update)
  })
  onBeforeUnmount(() => query?.removeEventListener('change', update))
  return fine
}
