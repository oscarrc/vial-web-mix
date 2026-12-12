// SPDX-License-Identifier: GPL-2.0-or-later
import { Command } from 'cmdk'
import { Check, ChevronsUpDown, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { displayBinding, parseKeycode, type KeycodeOption } from '@/lib/keycodes'

export function KeycodePicker({ id, label, value, options, disabled, onChange, accepts = () => true }: {
  id?: string
  label: string
  value: string
  options: readonly KeycodeOption[]
  disabled?: boolean
  onChange: (value: string) => void
  accepts?: (code: number) => boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  let inputCode: number | undefined
  let selectedCode: number | undefined
  try { inputCode = term ? parseKeycode(term) : undefined } catch { /* A partial search also matches the catalog. */ }
  try { selectedCode = parseKeycode(value) } catch { /* Raw expressions stay visible while being edited. */ }
  const selected = selectedCode === undefined ? value : selectedCode === 0 ? 'No key' : selectedCode === 1 ? 'Transparent' : displayBinding(selectedCode).description
  const results = open ? options.filter((option) => !option.masked && accepts(option.code) && (!term ||
    `${option.id} ${option.label} ${option.description}`.toLowerCase().includes(term))).slice(0, 100) : []
  const custom = inputCode !== undefined && accepts(inputCode) && !results.some((option) => option.code === inputCode)

  function choose(expression: string) {
    onChange(expression)
    setOpen(false)
    setQuery('')
  }

  return <Popover open={open} onOpenChange={(next) => { setOpen(next); setQuery('') }}>
    <PopoverTrigger asChild>
      <Button id={id} type="button" variant="outline" disabled={disabled} aria-label={`${label}: ${selected || 'Choose a keycode'}`}
        className="w-full min-w-0 justify-between text-left font-normal" title={value}>
        <span className="truncate">{selected || 'Choose a keycode'}</span><ChevronsUpDown className="text-muted-foreground" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" aria-label={`${label} keycode picker`}
      className="w-[min(22rem,var(--radix-popover-content-available-width))] p-0" onOpenAutoFocus={(event) => {
        event.preventDefault()
        if (event.currentTarget instanceof HTMLElement) event.currentTarget.querySelector('input')?.focus()
      }}>
      <Command label={`Select ${label.toLowerCase()}`} shouldFilter={false}>
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Command.Input value={query} onValueChange={setQuery} aria-label="Search or enter a QMK keycode"
            placeholder="Search or type a QMK keycode" className="h-10 w-full min-w-0 text-sm outline-none" autoFocus />
        </div>
        <Command.List className="max-h-[min(16rem,calc(var(--radix-popover-content-available-height)-3.5rem))] overflow-y-auto p-1.5">
          <Command.Empty className="p-3 text-sm text-muted-foreground">No matching keycodes.</Command.Empty>
          {custom && <Command.Item value={`expression ${term}`} onSelect={() => choose(query.trim())} className="keycode-result">
            <span>Use expression</span><code>{query.trim()}</code>
          </Command.Item>}
          {results.map(({ code, id: name, label: caption }) => (
            <Command.Item key={name} value={name} onSelect={() => choose(name)} className="keycode-result">
              <span>{code === 0 ? 'No key' : code === 1 ? 'Transparent' : caption}</span><code>{name}</code>
              {code === selectedCode && <Check size={14} aria-hidden="true" />}
            </Command.Item>
          ))}
        </Command.List>
      </Command>
    </PopoverContent>
  </Popover>
}
