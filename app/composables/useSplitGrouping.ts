// What the split view's rows are grouped by (utils/split-groups.ts): nothing, kind, owner or view.
// A look of the calendar, like "Category colours on events", so it is kept in this browser.
import { browserStore } from '~/utils/browser-store'
import { isSplitGrouping, type SplitGrouping } from '~/utils/split-groups'

export const SPLIT_GROUPING_KEY = 'web-calendar:split-grouping'

function stored(): SplitGrouping {
  try {
    const value = browserStore()?.getItem(SPLIT_GROUPING_KEY)
    return isSplitGrouping(value) ? value : 'none'
  } catch {
    return 'none'
  }
}

export function useSplitGrouping() {
  const grouping = useState<SplitGrouping>('split-grouping', stored)

  function set(value: SplitGrouping) {
    grouping.value = value
    try {
      browserStore()?.setItem(SPLIT_GROUPING_KEY, value)
    } catch {
      // Storage may be full or blocked: the choice still holds for this visit.
    }
  }

  return { grouping, set }
}
