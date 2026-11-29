import { useState } from 'react'
import { Button, Text, TextField } from '@ds'
import { BrandMark } from '../BrandMark.tsx'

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
    <div className="auth-gradient flex min-h-dvh items-center justify-center px-4">
      <form
        className="flex w-full max-w-[22rem] flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="flex flex-col items-center gap-3 text-center">
          <BrandMark className="size-[64px]" />
          <Text variant="display">ChromeFi PisoWifi</Text>
          <Text muted>Admin Dashboard</Text>
        </div>
        <TextField label="Admin password" kind="password" value={password} onChange={setPassword} error={error} />
        <Button submit loading={busy}>
          Log In
        </Button>
      </form>
    </div>
  )
}
