import { LayoutDashboard, type LucideIcon, Users } from 'lucide-react'
import type { Messages } from './messages/en'

export type NavigationItem = {
  /** A path registered in `router.tsx`. */
  to: string
  label: (m: Messages) => string
  icon: LucideIcon
}

export type NavigationSection = {
  label: (m: Messages) => string
  items: readonly NavigationItem[]
}

/**
 * The App's sidebar navigation. Add a page in `src/pages`, register its route in
 * `router.tsx`, then list it here. Navigation is never authorization: the API decides.
 */
export const navigation: readonly NavigationSection[] = [
  {
    label: (m) => m.navigationLabel,
    items: [
      { to: '/', label: (m) => m.navOverview, icon: LayoutDashboard },
      { to: '/members', label: (m) => m.navMembers, icon: Users },
    ],
  },
]

/** The item whose path matches, preferring the longest match; `/` matches only itself. */
export function activeNavigationItem(pathname: string): NavigationItem | undefined {
  let best: NavigationItem | undefined
  for (const section of navigation)
    for (const item of section.items) {
      const matches =
        item.to === '/'
          ? pathname === '/'
          : pathname === item.to || pathname.startsWith(`${item.to}/`)
      if (matches && (!best || item.to.length > best.to.length)) best = item
    }
  return best
}
