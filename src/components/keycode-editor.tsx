// SPDX-License-Identifier: GPL-2.0-or-later
import { useId, useState } from 'react'
import { KeycodePicker } from '@/components/keycode-picker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { decodeBinding, displayBinding, encodeBinding, formatKeycode, modifierNames, parseKeycode, type KeyBinding, type KeycodeOption } from '@/lib/keycodes'

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring'
const kinds = [
  ['key', 'Single key or action'], ['chord', 'Key + modifiers'],
  ['mod-tap', 'Tap key, hold modifiers'], ['layer-tap', 'Tap key, hold layer'],
] as const

export function KeycodeEditor({ label, value, options, layers, disabled, onChange, compact = false }: {
  label: string
  value: string
  options: readonly KeycodeOption[]
  layers: number
  disabled: boolean
  onChange: (expression: string) => void
  compact?: boolean
}) {
  const id = useId()
  const [expanded, setExpanded] = useState(!compact)
  const [rawOpen, setRawOpen] = useState(!compact)
  let binding: KeyBinding | undefined
  try { binding = decodeBinding(parseKeycode(value)) } catch { /* Let the expression be edited before parsing succeeds. */ }

  function update(next: KeyBinding) {
    onChange(formatKeycode(encodeBinding(next)))
  }

  function changeKind(kind: KeyBinding['kind']) {
    const key = binding?.key ?? 0
    const basicKey = key > 1 && key <= 255 ? key : 4
    switch (kind) {
      case 'key': update({ kind, key }); break
      case 'layer-tap': update({ kind, key: basicKey, layer: 0 }); break
      default: update({ kind, key: basicKey, modifiers: 1 }); break
    }
  }

  if (!expanded) return <div className="space-y-1.5">
    <label htmlFor={id} className="field-label">{label}</label>
    <KeycodePicker id={id} label={label} value={value} options={options} disabled={disabled} onChange={onChange} />
    <Button size="xs" type="button" variant="ghost" disabled={disabled} onClick={() => setExpanded(true)}>Build combination</Button>
  </div>

  return <div className="assignment-editor">
    <div>
      <label htmlFor={id + '-behavior'} className="field-label">{compact ? `${label} behavior` : 'Behavior'}</label>
      <select id={id + '-behavior'} className={selectClass} value={binding?.kind ?? ''} disabled={disabled}
        onChange={(event) => changeKind(event.target.value as KeyBinding['kind'])}>
        {!binding && <option value="" disabled>Choose a behavior</option>}
        {kinds.map(([kind, name]) => <option value={kind} key={kind}>{name}</option>)}
      </select>
    </div>
    {binding && <div>
      <label htmlFor={id + '-key'} className="field-label">{binding.kind.endsWith('-tap') ? 'Tap key' : 'Key or action'}</label>
      <KeycodePicker id={id + '-key'} label={binding.kind.endsWith('-tap') ? 'Tap key' : 'Key or action'}
        value={formatKeycode(binding.key)} options={options} disabled={disabled}
        accepts={binding.kind === 'key' ? undefined : (code) => code <= 255}
        onChange={(expression) => update({ ...binding, key: parseKeycode(expression) })} />
    </div>}
    {binding && 'modifiers' in binding && <fieldset className="min-w-0">
      <legend className="field-label">{binding.kind === 'mod-tap' ? 'Hold modifiers' : 'Modifiers'}</legend>
      <div className="flex flex-wrap gap-1.5">
        {modifierNames.map((name, bit) => {
          const mask = 1 << bit
          const active = Boolean(binding.modifiers & mask)
          return <Button key={name} type="button" variant={active ? 'secondary' : 'outline'} size="xs" disabled={disabled}
            aria-pressed={active} className={active ? 'assignment-modifier-active' : undefined}
            onClick={() => update({ ...binding, modifiers: binding.modifiers ^ mask })}>{name}</Button>
        })}
      </div>
      <label htmlFor={id + '-side'} className="sr-only">Modifier side</label>
      <select id={id + '-side'} className={selectClass + ' mt-2'} value={binding.modifiers & 16 ? 'right' : 'left'} disabled={disabled}
        onChange={(event) => update({ ...binding, modifiers: (binding.modifiers & 15) | (event.target.value === 'right' ? 16 : 0) })}>
        <option value="left">Left modifiers</option><option value="right">Right modifiers</option>
      </select>
    </fieldset>}
    {binding?.kind === 'layer-tap' && <div>
      <label htmlFor={id + '-layer'} className="field-label">Hold layer</label>
      <select id={id + '-layer'} className={selectClass} value={binding.layer} disabled={disabled}
        onChange={(event) => update({ ...binding, layer: Number(event.target.value) })}>
        {Array.from({ length: layers }, (_, layer) => <option value={layer} key={layer}>Layer {layer}</option>)}
      </select>
    </div>}
    {compact && <div className="flex flex-wrap gap-1">
      <Button size="xs" type="button" variant="ghost" onClick={() => setExpanded(false)}>Close builder</Button>
      <Button size="xs" type="button" variant="ghost" aria-expanded={rawOpen} onClick={() => setRawOpen(!rawOpen)}>QMK expression</Button>
    </div>}
    {rawOpen && <div>
      <label className="field-label" htmlFor={id + '-qmk'}>QMK keycode</label>
      <Input id={id + '-qmk'} className="code-input" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}
        autoComplete="off" spellCheck={false} aria-invalid={!binding && value.length > 0} />
      <p className="field-help">{binding ? displayBinding(encodeBinding(binding)).description : 'Enter a keycode or QMK expression.'}</p>
    </div>}
  </div>
}
