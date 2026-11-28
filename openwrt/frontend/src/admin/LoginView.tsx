import { useState } from 'react'
import { Button, Card, Text, TextField } from '@ds'

export function LoginView({ onLogin }: { onLogin: (password: string) => Promise<string | null> }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)

  async function submit() {
    setBusy(true)
    const err = await onLogin(password)
    setBusy(false)
    setError(err ?? undefined)
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg px-4">
      <Card padding="lg">
        <form
          className="flex w-[280px] flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <Text variant="title">ChromeFi PisoWifi</Text>
          <Text variant="caption" muted>
            Admin Dashboard
          </Text>
          <TextField label="Admin password" kind="password" value={password} onChange={setPassword} error={error} />
          <Button submit loading={busy}>
            Log In
          </Button>
        </form>
      </Card>
    </div>
  )
}
