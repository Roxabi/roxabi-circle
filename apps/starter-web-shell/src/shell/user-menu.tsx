import { DropdownMenuSeparator, NavUser } from '@kit/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { signOut } from '../api'
import { useLocale } from '../messages'
import { forgetOrganization } from '../organization'
import { resetSession, useSignedInSession } from '../session'
import { PreferenceMenuItems } from './preferences'

export function UserMenu() {
  const { m } = useLocale()
  const me = useSignedInSession()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const logout = useMutation({
    mutationFn: signOut,
    onSuccess: async () => {
      // Leave the shell first: its components read the session until they unmount.
      await navigate({ to: '/login' })
      resetSession(queryClient)
      forgetOrganization()
    },
  })

  return (
    <>
      {logout.isError ? (
        <p role="alert" className="px-2 text-xs text-destructive">
          {m.signOutFailed}
        </p>
      ) : null}
      <NavUser
        user={{ name: me.name || me.email || me.subject, email: me.email ?? '' }}
        logoutLabel={m.signOut}
        onLogout={() => logout.mutate()}
      >
        <PreferenceMenuItems />
        <DropdownMenuSeparator />
      </NavUser>
    </>
  )
}
