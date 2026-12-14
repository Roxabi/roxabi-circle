import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@kit/ui'
import { Building2, ChevronsUpDown } from 'lucide-react'
import { useLocale } from '../messages'
import { useOrganization } from '../organization'

/** Lists the session's memberships; choosing one switches the active Organization. */
export function OrganizationSwitcher() {
  const { m } = useLocale()
  const { isMobile, setOpenMobile } = useSidebar()
  const { organizations, active, select } = useOrganization()
  if (!active) return null

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                className="data-open:bg-sidebar-accent data-open:text-sidebar-accent-foreground"
              />
            }
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background">
              <Building2 aria-hidden="true" className="size-4" />
            </span>
            <span className="grid flex-1 text-left text-sm leading-tight">
              <span className="truncate text-xs text-muted-foreground">{m.organization}</span>
              <span className="truncate font-medium">{active.name}</span>
            </span>
            <ChevronsUpDown aria-hidden="true" className="ml-auto size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="min-w-56"
            align="start"
            side={isMobile ? 'bottom' : 'right'}
            sideOffset={4}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel>{m.organizations}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={active.id}
                onValueChange={(organizationId: string) => {
                  select(organizationId)
                  setOpenMobile(false)
                }}
              >
                {organizations.map((organization) => (
                  <DropdownMenuRadioItem key={organization.id} value={organization.id} closeOnClick>
                    <span className="truncate">{organization.name}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
