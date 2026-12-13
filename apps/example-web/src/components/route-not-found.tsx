import { buttonVariants, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@kit/ui'
import { Link } from '@tanstack/react-router'
import { useLocale } from '../lib/locale'

export function RouteNotFound() {
  const { m } = useLocale()
  return (
    <main className="flex min-h-svh items-center justify-center p-8">
      <Card className="w-full max-w-md text-center">
        <CardHeader>
          <CardTitle>{m.notFoundTitle}</CardTitle>
          <CardDescription>{m.notFoundDesc}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link to="/" className={buttonVariants()}>
            {m.navDashboard}
          </Link>
        </CardContent>
      </Card>
    </main>
  )
}
