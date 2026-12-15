import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  StateBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@kit/ui'
import { useQuery } from '@tanstack/react-query'
import { getMembers } from '../api'
import { useLocale } from '../messages'
import { organizationQueryKey, useActiveOrganization } from '../organization'
import { useSignedInSession } from '../session'

/** A sample Organization-scoped query: keyed and requested with the same Organization. */
function useMembers(organizationId: string) {
  return useQuery({
    queryKey: organizationQueryKey(organizationId, 'members'),
    queryFn: ({ signal }) => getMembers(organizationId, signal),
  })
}

export function MembersPage() {
  const { m } = useLocale()
  const organization = useActiveOrganization()
  const { subject } = useSignedInSession()
  const members = useMembers(organization.id)

  return (
    <Card>
      <CardHeader>
        <CardDescription>{m.membersDescription}</CardDescription>
      </CardHeader>
      <CardContent>
        {members.isPending ? (
          <StateBlock state="loading" title={m.membersLoading} />
        ) : members.isError ? (
          <StateBlock
            state="error"
            title={m.membersError}
            action={
              <Button type="button" variant="outline" onClick={() => void members.refetch()}>
                {m.retry}
              </Button>
            }
          />
        ) : members.data.length === 0 ? (
          <StateBlock state="empty" title={m.membersEmpty} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{m.memberColumn}</TableHead>
                <TableHead>{m.roleColumn}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.data.map((member) => (
                <TableRow key={member.id}>
                  <TableCell className="font-mono text-xs break-all whitespace-normal">
                    {member.userId}
                    {member.userId === subject ? (
                      <Badge variant="secondary" className="ml-2">
                        {m.you}
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell>{member.role}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
