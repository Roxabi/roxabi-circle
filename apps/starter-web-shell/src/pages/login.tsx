import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  PasswordInput,
} from '@kit/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { signIn } from '../api'
import { identity } from '../identity/identity'
import { useLocale } from '../messages'
import { resetSession } from '../session'
import { BrandMark } from '../shell/brand'
import { PreferenceBar } from '../shell/preferences'

export function LoginPage() {
  const { m } = useLocale()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const login = useMutation({
    mutationFn: () => signIn(email, password),
    onSuccess: async () => {
      // A new user must never see data cached for the previous one.
      resetSession(queryClient)
      await navigate({ to: '/' })
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    login.mutate()
  }

  return (
    <div className="flex min-h-svh flex-col gap-6 p-4 sm:p-6">
      <PreferenceBar />
      <main className="flex flex-1 items-center justify-center">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <div className="flex items-center gap-2">
              <BrandMark />
              <span className="font-semibold">{identity.name}</span>
            </div>
            <CardTitle>
              <h1>{m.signInTitle}</h1>
            </CardTitle>
            <CardDescription>{m.signInDescription}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="email">{m.email}</FieldLabel>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="password">{m.password}</FieldLabel>
                  <PasswordInput
                    id="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    showPasswordLabel={m.showPassword}
                    hidePasswordLabel={m.hidePassword}
                  />
                </Field>
                {login.isError ? <FieldError>{m.signInFailed}</FieldError> : null}
                <Button type="submit" disabled={login.isPending}>
                  {login.isPending ? m.signingIn : m.signIn}
                </Button>
              </FieldGroup>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  )
}
