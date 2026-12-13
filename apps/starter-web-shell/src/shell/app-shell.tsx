import { HttpError } from '@kit/api-client'
import {
  Separator,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  StateBlock,
  useSidebar,
} from '@kit/ui'
import { Link, Navigate, Outlet, useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'
import { identity } from '../identity/identity'
import { useLocale } from '../messages'
import { activeNavigationItem, navigation } from '../navigation'
import { OrganizationProvider, useOrganization } from '../organization'
import { useSession } from '../session'
import { BrandMark } from './brand'
import { OrganizationSwitcher } from './org-switcher'
import { LoadingPage, SessionErrorPage } from './state-pages'
import { UserMenu } from './user-menu'

function BrandLink() {
  const { setOpenMobile } = useSidebar()
  return (
    <SidebarMenuButton size="lg" render={<Link to="/" onClick={() => setOpenMobile(false)} />}>
      <BrandMark />
      <span className="truncate font-semibold">{identity.name}</span>
    </SidebarMenuButton>
  )
}

function NavigationMenu({ pathname }: { pathname: string }) {
  const { m } = useLocale()
  const { setOpenMobile } = useSidebar()
  const current = activeNavigationItem(pathname)
  return navigation.map((section) => (
    <SidebarGroup key={section.label(m)}>
      <SidebarGroupLabel>{section.label(m)}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {section.items.map((item) => (
            <SidebarMenuItem key={item.to}>
              <SidebarMenuButton
                isActive={item === current}
                tooltip={item.label(m)}
                render={<Link to={item.to} onClick={() => setOpenMobile(false)} />}
              >
                <item.icon aria-hidden="true" />
                <span>{item.label(m)}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  ))
}

function PageArea() {
  const { m } = useLocale()
  const { active } = useOrganization()
  if (!active)
    return (
      <StateBlock
        state="empty"
        title={m.noOrganizationTitle}
        description={m.noOrganizationDescription}
      />
    )
  // A new Organization remounts the page, so no local state survives the switch either.
  return <Outlet key={active.id} />
}

function ShellFrame() {
  const { m } = useLocale()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const title = activeNavigationItem(pathname)?.label(m)

  useEffect(() => {
    document.title = title ? `${title} · ${identity.name}` : identity.name
  }, [title])

  return (
    <SidebarProvider>
      <Sidebar
        collapsible="icon"
        mobileTitle={m.navigationTitle}
        mobileDescription={m.navigationDescription}
      >
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <BrandLink />
            </SidebarMenuItem>
          </SidebarMenu>
          <OrganizationSwitcher />
        </SidebarHeader>
        <SidebarContent>
          <NavigationMenu pathname={pathname} />
        </SidebarContent>
        <SidebarFooter>
          <UserMenu />
        </SidebarFooter>
        <SidebarRail toggleLabel={m.toggleSidebar} />
      </Sidebar>
      <SidebarInset>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" toggleLabel={m.toggleSidebar} />
          <Separator
            orientation="vertical"
            className="mr-2 data-vertical:h-4 data-vertical:self-auto"
          />
          <h1 className="truncate text-sm font-medium">{title ?? identity.name}</h1>
        </header>
        <div className="flex flex-1 flex-col gap-4 p-4 lg:p-6">
          <PageArea />
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}

/** Signed-in layout: gates on the session, then renders the sidebar shell around the page. */
export function ShellLayout() {
  const session = useSession()
  if (session.isPending) return <LoadingPage />
  if (session.error instanceof HttpError && session.error.status === 401)
    return <Navigate to="/login" />
  // A failed background refetch keeps the loaded session; only a missing one blocks the shell.
  if (!session.data) return <SessionErrorPage onRetry={() => void session.refetch()} />
  return (
    <OrganizationProvider>
      <ShellFrame />
    </OrganizationProvider>
  )
}
