import { Card, CardDescription, CardHeader, CardTitle } from '@kit/ui'
import { useLocale } from '../messages'
import { useActiveOrganization } from '../organization'

export function OverviewPage() {
  const { m } = useLocale()
  const organization = useActiveOrganization()
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{organization.name}</h2>
        </CardTitle>
        <CardDescription>
          {m.overviewDescription(organization.name, organization.role)}
        </CardDescription>
        <CardDescription>{m.overviewHint}</CardDescription>
      </CardHeader>
    </Card>
  )
}
