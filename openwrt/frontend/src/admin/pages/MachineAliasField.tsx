import { useState } from 'react'
import { Button, Text, TextField } from '@ds'
import { ApiError } from '../../api.ts'
import { aliasError, setMachineAlias } from '../api.ts'

type MachineAliasFieldProps = {
  alias: string
  /** Renamed here and ChromeFi Manager hasn't confirmed it yet. */
  pending: boolean
  /** Reloads the license status after a rename. */
  onSaved: () => void
}

/** This machine's name in ChromeFi Manager. A rename here reaches the
 * Manager with the next heartbeat (sent right away); a rename made in the
 * Manager shows up here within about two minutes. */
export function MachineAliasField({ alias, pending, onSaved }: MachineAliasFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function save() {
    if (draft === null) return
    const next = draft.trim()
    const invalid = aliasError(next)
    if (invalid) return setError(invalid)
    setBusy(true)
    setError(undefined)
    try {
      await setMachineAlias(next)
      setDraft(null)
      onSaved()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save the alias')
    } finally {
      setBusy(false)
    }
  }

  if (draft === null) {
    return (
      <div className="flex flex-col gap-[0.25rem]">
        <Text variant="caption" muted>
          Machine alias
        </Text>
        <div className="flex flex-wrap items-center gap-[0.75rem]">
          <span className="text-sm text-text">{alias || 'No alias yet'}</span>
          <Button variant="ghost" size="sm" onPress={() => setDraft(alias)}>
            {alias ? 'Rename' : 'Add alias'}
          </Button>
        </div>
        {pending && (
          <Text variant="caption" muted>
            Sending to ChromeFi Manager...
          </Text>
        )}
      </div>
    )
  }

  return (
    <div className="flex max-w-sm flex-col gap-[0.5rem]">
      <TextField label="Machine alias" value={draft} onChange={setDraft} error={error} placeholder="Plaza branch" />
      <div className="flex gap-[0.75rem]">
        <Button size="sm" onPress={() => void save()} loading={busy}>
          Save
        </Button>
        <Button variant="ghost" size="sm" onPress={() => setDraft(null)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
