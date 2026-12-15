import { createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router'
import { LoginPage } from './pages/login'
import { MembersPage } from './pages/members'
import { OverviewPage } from './pages/overview'
import { ShellLayout } from './shell/app-shell'
import { ErrorPage, NotFoundPage } from './shell/state-pages'

const rootRoute = createRootRoute({ component: Outlet })
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
})
/** Pages below this layout require a session and render inside the sidebar shell. */
const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'shell',
  component: ShellLayout,
})
const overviewRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/',
  component: OverviewPage,
})
const membersRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/members',
  component: MembersPage,
})

const routeTree = rootRoute.addChildren([
  loginRoute,
  shellRoute.addChildren([overviewRoute, membersRoute]),
])

export function createAppRouter() {
  return createRouter({
    routeTree,
    defaultErrorComponent: ErrorPage,
    defaultNotFoundComponent: NotFoundPage,
  })
}
