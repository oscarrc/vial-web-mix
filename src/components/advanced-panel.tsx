// SPDX-License-Identifier: GPL-2.0-or-later
import { useEffect, useRef, useState } from "react"
import { ArrowDown, ArrowUp, ChevronDown, Keyboard, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { KeycodeEditor } from "@/components/keycode-editor"
import { KeycodePicker } from "@/components/keycode-picker"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { availableKeycodes, formatKeycode, parseKeycode, type KeycodeOption } from "@/lib/keycodes"
import {
  dynamicEntries, prepareMacroBytes, qmkTabs, readDynamicCounts, readDynamicEntry,
  readMacros, readQmkSettings, writeDynamicEntry, writeMacros, writeQmkSettings,
} from "@/lib/vial-advanced"
import type { AdvancedTab, DynamicTab, MacroMemory } from "@/lib/vial-advanced"
import type { Macro, MacroAction } from "@/lib/vial-macros"
import type { VialDevice } from "@/lib/vial"

interface AdvancedProps {
  device: VialDevice | null
  tab: AdvancedTab
  unlocked: boolean
  busy: boolean
  onUnlock: () => void
  onError: (message: string) => void
  onBusyChange?: (busy: boolean) => void
}

type Connected = Omit<AdvancedProps, "device"> & { device: VialDevice }
type ReadState<T> = { kind: "loading" } | { kind: "ready"; value: T } | { kind: "error"; message: string }

const selectClass = "h-9 w-full appearance-none rounded-md border border-input bg-background px-3 pr-9 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
const sectionClass = "min-w-0 overflow-hidden rounded-xl border border-border bg-card"
const divider = "border-b border-border/80"
const modBits = [
  [0, "Left Ctrl"], [1, "Left Shift"], [2, "Left Alt"], [3, "Left GUI"],
  [4, "Right Ctrl"], [5, "Right Shift"], [6, "Right Alt"], [7, "Right GUI"],
] as const

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "The keyboard did not complete the request."
}

function useData<T>(device: VialDevice, load: (device: VialDevice) => Promise<T>) {
  const [state, setState] = useState<ReadState<T>>({ kind: "loading" })
  const loadRef = useRef(load)
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    let current = true
    loadRef.current(device).then(
      (value) => { if (current) setState({ kind: "ready", value }) },
      (error: unknown) => { if (current) setState({ kind: "error", message: errorText(error) }) },
    )
    return () => { current = false }
  }, [device, generation])

  return {
    state,
    retry: () => {
      setState({ kind: "loading" })
      setGeneration((value) => value + 1)
    },
    set: (value: T) => setState({ kind: "ready", value }),
  }
}

function useSave({ onError, onBusyChange }: Connected) {
  const [working, setWorking] = useState(false)
  const [saved, setSaved] = useState(false)
  const busyRef = useRef(false)

  async function save(action: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true
    setWorking(true)
    setSaved(false)
    onBusyChange?.(true)
    try {
      await action()
      setSaved(true)
    } catch (error) {
      onError(errorText(error))
    } finally {
      busyRef.current = false
      setWorking(false)
      onBusyChange?.(false)
    }
  }

  return { save, saved, working, changed: () => setSaved(false) }
}

function DataState({ state, onRetry }: { state: Exclude<ReadState<unknown>, {kind: "ready"}>; onRetry: () => void }) {
  if (state.kind === "loading") {
    return <p role="status" className="rounded-xl border bg-card px-6 py-10 text-sm text-muted-foreground">Reading keyboard…</p>
  }
  return <div role="alert" className="rounded-xl border bg-card p-6">
    <p className="mb-4 text-sm text-destructive">{state.message}</p>
    <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>
  </div>
}

function EmptyEditor({ text }: { text: string }) {
  return <div className="rounded-xl border bg-card px-6 py-10 text-sm text-muted-foreground">{text}</div>
}

function EditorFooter({ unlocked, busy, changed, saved, onUndo, onSave, onUnlock }: {
  unlocked: boolean; busy: boolean; changed: boolean; saved: boolean
  onUndo: () => void; onSave: () => void; onUnlock: () => void
}) {
  return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/80 px-5 py-4">
    <p aria-live="polite" className="text-sm text-muted-foreground">
      {saved ? "Saved to keyboard." : changed ? "Unsaved changes" : "No pending changes"}
    </p>
    <div className="flex items-center gap-2">
      <Button variant="ghost" size="sm" disabled={busy || !changed} onClick={onUndo}>Discard</Button>
      <Button size="sm" disabled={busy || (unlocked && !changed)} onClick={unlocked ? onSave : onUnlock}>
        {busy ? "Working…" : unlocked ? "Save changes" : "Unlock to save"}
      </Button>
    </div>
  </div>
}

function SlotRail({ label, prefix, populated, current, onPick, disabled }: {
  label: string; prefix: string; populated: readonly boolean[]; current: number; onPick: (index: number) => void; disabled: boolean
}) {
  return <aside aria-label={label} className="slot-rail">
    <div className="slot-heading"><span>Slots</span><span>{populated.length}</span></div>
    <div className="slot-grid">
      {populated.map((configured, index) => (
        <button type="button" aria-pressed={current === index} key={index} disabled={disabled} onClick={() => onPick(index)}
          title={configured ? "Configured" : "Empty"} className="slot-button">
          {prefix}{index}{configured && <span className="slot-dot"><span className="sr-only"> configured</span></span>}
        </button>
      ))}
    </div>
  </aside>
}

function BitControls({ labels, value, onChange, disabled }: {
  labels: ReadonlyArray<readonly [number, string]>; value: number; onChange: (value: number) => void; disabled: boolean
}) {
  return <div className="flex flex-wrap gap-1.5">
    {labels.map(([bit, label]) => {
      const pressed = (value & (1 << bit)) !== 0
      return <Button key={bit} type="button" size="sm" variant={pressed ? "secondary" : "outline"}
        aria-pressed={pressed} disabled={disabled} onClick={() => onChange((value ^ (1 << bit)) >>> 0)}
        className="h-7 px-2 text-xs">
        {label}
      </Button>
    })}
  </div>
}

function DynamicEditor(props: Connected & { tab: DynamicTab }) {
  const { device, tab } = props
  const spec = dynamicEntries[tab]
  const { state, set, retry } = useData(device, async (source) => {
    const count = (await readDynamicCounts(source))[tab]
    const entries = []
    for (let index = 0; index < count; index++) entries.push(await readDynamicEntry(source, tab, index))
    return entries
  })
  const [slot, chooseSlot] = useState(0)
  const [drafts, setDrafts] = useState<Record<number, string[]>>({})
  const saving = useSave(props)
  const disabled = props.busy || saving.working
  if (state.kind !== "ready") return <DataState state={state} onRetry={retry} />
  const entries = state.value
  if (entries.length === 0) return <EmptyEditor text="This firmware does not expose any slots for this editor." />
  const options = availableKeycodes(device.info)

  const entry = entries[slot]
  const original = spec.fields.map((field, index) => field.kind === "key" ? formatKeycode(entry[index]) : String(entry[index]))
  const draft = drafts[slot] ?? original
  const changed = draft.some((value, index) => value !== original[index])
  const input = (index: number, value: string) => {
    setDrafts((previous) => ({
      ...previous,
      [slot]: (previous[slot] ?? original).map((current, position) => position === index ? value : current),
    }))
    saving.changed()
  }
  const undo = () => { setDrafts((previous) => ({ ...previous, [slot]: original })); saving.changed() }

  return <div className={sectionClass}>
    <div className="slot-editor">
      <SlotRail label={`${spec.title} slots`} prefix={tab === "tap-dance" ? "TD" : "#"}
        populated={entries.map((values) => spec.fields.some((field, index) => field.kind === "key" && values[index] !== 0))}
        current={slot} disabled={disabled} onPick={(value) => { chooseSlot(value); saving.changed() }} />
      <div className="min-w-0">
        <div className={`${divider} editor-heading`}>
          <h2 className="text-base font-semibold">{spec.title} {slot}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {tab === "combos" ? "Set the keys pressed together and the keycode they send." :
              tab === "tap-dance" ? "Assign a keycode to each tap and hold pattern." :
              tab === "alt-repeat" ? "Set an alternate action for a previously pressed key." :
              "Replace a keycode when the selected modifiers are active."}
          </p>
        </div>
        <div className="editor-fields grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {spec.fields.map((field, index) => {
            const id = `${tab}-field-${field.id}`
            if (field.kind === "key") return <KeycodeEditor key={field.id} compact label={field.label} value={draft[index]}
              layers={device.info.layers} options={options} disabled={disabled} onChange={(value) => input(index, value)} />
            if (field.kind === "number") {
              return <label className="block min-w-0" key={field.id} htmlFor={id}>
                <span className="mb-1.5 block text-sm font-medium">{field.label}</span>
                <Input id={id} disabled={disabled} type="number" min={0} max={65535}
                  value={draft[index]} onChange={(event) => input(index, event.target.value)} />
              </label>
            }
            const labels = field.kind === "modifiers" ? modBits : field.kind === "options" ? field.bits :
              Array.from({ length: Math.min(16, device.info.layers) }, (_, layer) => [layer, String(layer)] as const)
            return <fieldset className="min-w-0 sm:col-span-2" key={field.id}>
              <legend className="mb-1.5 text-sm font-medium">{field.label}</legend>
              <BitControls value={Number(draft[index])} onChange={(value) => input(index, String(value))} labels={labels} disabled={disabled} />
            </fieldset>
          })}
        </div>
        <EditorFooter unlocked={props.unlocked} busy={disabled} changed={changed} saved={saving.saved}
          onUndo={undo} onUnlock={props.onUnlock} onSave={() => void saving.save(async () => {
            const values = spec.fields.map((field, index) => {
              if (field.kind === "key") return parseKeycode(draft[index].trim())
              if (draft[index] === "") throw new Error(`${field.label} is required.`)
              return Number(draft[index])
            })
            await writeDynamicEntry(device, tab, slot, values)
            set(entries.map((prior, index) => index === slot ? values : prior))
            setDrafts((previous) => {
              const next = { ...previous }
              delete next[slot]
              return next
            })
          })} />
      </div>
    </div>
  </div>
}

const actionLabels: Record<MacroAction["kind"], string> = {
  text: "Type text", tap: "Tap keys", down: "Press keys", up: "Release keys", delay: "Wait",
}
const actionKinds = ["text", "tap", "down", "up", "delay"] as const
const capturedCodes: Readonly<Record<string, string>> = {
  Enter: "KC_ENT", Space: "KC_SPC", Backspace: "KC_BSPC", Delete: "KC_DEL",
  Insert: "KC_INS", Home: "KC_HOME", End: "KC_END", PageUp: "KC_PGUP", PageDown: "KC_PGDN",
  ArrowUp: "KC_UP", ArrowDown: "KC_DOWN", ArrowLeft: "KC_LEFT", ArrowRight: "KC_RGHT",
  ShiftLeft: "KC_LSFT", ShiftRight: "KC_RSFT", ControlLeft: "KC_LCTL", ControlRight: "KC_RCTL",
  AltLeft: "KC_LALT", AltRight: "KC_RALT", MetaLeft: "KC_LGUI", MetaRight: "KC_RGUI",
  Minus: "KC_MINS", Equal: "KC_EQL", Backquote: "KC_GRV", BracketLeft: "KC_LBRC",
  BracketRight: "KC_RBRC", Backslash: "KC_BSLS", Semicolon: "KC_SCLN", Quote: "KC_QUOT",
  Comma: "KC_COMM", Period: "KC_DOT", Slash: "KC_SLSH", CapsLock: "KC_CAPS",
}

function captureCode(code: string) {
  if (/^Key[A-Z]$/.test(code)) return `KC_${code.slice(3)}`
  if (/^Digit\d$/.test(code)) return `KC_${code.slice(5)}`
  if (/^F(?:[1-9]|1\d|2[0-4])$/.test(code)) return `KC_${code}`
  return capturedCodes[code]
}

function MacroCapture({ onFinish }: { onFinish: (actions: Macro) => void }) {
  const field = useRef<HTMLDivElement>(null)
  const pressed = useRef(new Map<string, string>())
  const capture = useRef<Macro>([])
  const finished = useRef(false)
  const [count, setCount] = useState(0)
  useEffect(() => { field.current?.focus() }, [])

  function finish() {
    if (finished.current) return
    finished.current = true
    onFinish([
      ...capture.current,
      ...Array.from(pressed.current.values(), (code): MacroAction => ({ kind: "up", keys: [code] })),
    ])
  }

  return <div ref={field} tabIndex={0} role="group" aria-label="Recording macro keys"
    className="space-y-2 rounded-lg border border-ring bg-background p-3 outline-none ring-2 ring-ring/25"
    onBlur={finish}
    onKeyDown={(event) => {
      if (event.code === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        finish()
        return
      }
      const code = captureCode(event.code)
      if (!code) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat || pressed.current.has(event.code)) return
      if (capture.current.length >= 512) { finish(); return }
      pressed.current.set(event.code, code)
      capture.current.push({ kind: "down", keys: [code] })
      setCount(capture.current.length)
    }}
    onKeyUp={(event) => {
      const code = pressed.current.get(event.code)
      if (!code) return
      event.preventDefault()
      event.stopPropagation()
      pressed.current.delete(event.code)
      capture.current.push({ kind: "up", keys: [code] })
      setCount(capture.current.length)
    }}>
    <p className="text-sm font-medium">Recording key presses and releases</p>
    <p className="text-xs text-muted-foreground">Press Escape or leave this field to stop. Add Escape, Tab, and waits in the action editor.</p>
    <p aria-live="polite" className="font-mono text-xs text-muted-foreground">{count} actions</p>
  </div>
}

function createAction(kind: string): MacroAction {
  switch (kind) {
    case "tap":
    case "down":
    case "up": return { kind, keys: ["KC_A"] }
    case "delay": return { kind, ms: 100 }
    default: return { kind: "text", text: "" }
  }
}

function MacroActionRow({ action, index, length, disabled, update, move, remove, protocol, keycodes }: {
  action: MacroAction; index: number; length: number; disabled: boolean; protocol: number
  keycodes: readonly KeycodeOption[]
  update: (action: MacroAction) => void; move: (distance: number) => void; remove: () => void
}) {
  const title = `Action ${index + 1}`
  return <div className="rounded-lg border border-border/80 bg-background p-3">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="relative min-w-32 flex-1">
        <select aria-label={`${title} type`} className={selectClass} value={action.kind} disabled={disabled}
          onChange={(event) => update(createAction(event.target.value))}>
          {actionKinds.filter((kind) => protocol >= 2 || kind !== "delay").map((kind) =>
            <option key={kind} value={kind}>{actionLabels[kind]}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute top-2.5 right-3 size-4 text-muted-foreground" aria-hidden="true" />
      </div>
      <div className="flex gap-1">
        <Button size="icon-sm" variant="ghost" disabled={disabled || index === 0} onClick={() => move(-1)} aria-label={`Move ${title.toLowerCase()} up`}><ArrowUp aria-hidden="true" /></Button>
        <Button size="icon-sm" variant="ghost" disabled={disabled || index + 1 === length} onClick={() => move(1)} aria-label={`Move ${title.toLowerCase()} down`}><ArrowDown aria-hidden="true" /></Button>
        <Button size="icon-sm" variant="ghost" disabled={disabled} onClick={remove} aria-label={`Remove ${title.toLowerCase()}`}><Trash2 aria-hidden="true" /></Button>
      </div>
    </div>
    {action.kind === "text" ? (
      <textarea aria-label={`${title} text`} disabled={disabled} placeholder="Text to type" value={action.text}
        className="min-h-16 w-full resize-y rounded-md border border-input bg-background p-2.5 font-mono text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
        onChange={(event) => update({ kind: "text", text: event.target.value })} />
    ) : action.kind === "delay" ? (
      <label className="inline-flex items-center gap-2 text-sm text-muted-foreground">
        <Input aria-label={`${title} delay`} className="w-28" disabled={disabled} type="number" min={0} max={65024}
          value={Number.isNaN(action.ms) ? "" : action.ms} onChange={(event) => update({ kind: "delay", ms: event.target.valueAsNumber })} /> ms
      </label>
    ) : (
      <div className="space-y-2">
        {action.keys.map((key, position) => (
          <div className="flex items-center gap-2" key={position}>
            <div className="min-w-0 flex-1"><KeycodePicker label={`${title} key ${position + 1}`} value={key} disabled={disabled}
              options={keycodes} accepts={(code) => code > 0 && code <= (protocol >= 5 ? 0xff00 : 255)} onChange={(value) => update({
                ...action, keys: action.keys.map((previous, i) => i === position ? value : previous),
              })} /></div>
            <Button size="icon-sm" variant="ghost" disabled={disabled} aria-label={`Remove ${title.toLowerCase()} key ${position + 1}`}
              onClick={() => update({ ...action, keys: action.keys.filter((_, i) => i !== position) })}><Trash2 aria-hidden="true" /></Button>
          </div>
        ))}
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => update({ ...action, keys: [...action.keys, "KC_A"] })}>
          <Plus aria-hidden="true" /> Add key
        </Button>
      </div>
    )}
  </div>
}

function MacroEditor(props: Connected) {
  const { device } = props
  const { state, set, retry } = useData(device, readMacros)
  const [slot, setSlot] = useState(0)
  const [draft, setDraft] = useState<Macro[] | null>(null)
  const [recording, setRecording] = useState(false)
  const saving = useSave(props)
  const disabled = props.busy || saving.working || recording
  if (state.kind !== "ready") return <DataState state={state} onRetry={retry} />
  const memory: MacroMemory = state.value
  if (memory.count === 0 || memory.capacity === 0) return <EmptyEditor text="This firmware does not expose macro memory." />
  const keycodes = availableKeycodes(device.info)
  const macros = draft ?? memory.macros
  const current = macros[slot] ?? []
  const changed = memory.interrupted || JSON.stringify(macros) !== JSON.stringify(memory.macros)
  function update(macro: Macro) {
    setDraft(macros.map((prior, index) => index === slot ? macro : prior))
    saving.changed()
  }
  let used: number | undefined
  try {
    used = prepareMacroBytes(macros, memory, device.info.vialProtocol).length
  } catch {
    // Keep an invalid draft editable. Save displays the exact encoding error.
  }
  return <div className={sectionClass}>
    <div className="slot-editor">
      <SlotRail label="Macro slots" prefix="M" populated={macros.map((actions) => actions.length > 0)} current={slot} disabled={disabled}
        onPick={(index) => { setSlot(index); saving.changed() }} />
      <div className="min-w-0">
        <div className={`${divider} editor-heading flex flex-wrap items-start justify-between gap-2`}>
          <div>
            <h2 className="text-base font-semibold">Macro M{slot}</h2>
            <p className="mt-1 text-sm text-muted-foreground">Assign M{slot} to a key in the keymap to play these actions.</p>
          </div>
          <span className="rounded-md bg-muted px-2 py-1 font-mono text-xs text-muted-foreground">
            {used === undefined ? "Check macro actions" : `${used} / ${memory.capacity} bytes`}
          </span>
        </div>
        <div className="editor-fields space-y-3">
          {memory.interrupted && <p role="alert" className="rounded-lg border p-3 text-sm text-destructive">An earlier macro write was interrupted. Review the recovered slots and save to re-enable playback.</p>}
          {current.length === 0 && <p className="text-sm text-muted-foreground">This slot is empty.</p>}
          {current.map((action, index) => (
            <MacroActionRow key={index} action={action} index={index} length={current.length}
              protocol={device.info.vialProtocol} disabled={disabled} keycodes={keycodes}
              update={(next) => update(current.map((item, position) => position === index ? next : item))}
              remove={() => update(current.filter((_, position) => position !== index))}
              move={(distance) => {
                const next = [...current]
                next.splice(index + distance, 0, ...next.splice(index, 1))
                update(next)
              }} />
          ))}
          {recording ? <MacroCapture onFinish={(actions) => {
            if (actions.length > 0) update([...current, ...actions])
            setRecording(false)
          }} /> : (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={disabled} onClick={() => update([...current, createAction("text")])}>
                <Plus aria-hidden="true" /> Add action
              </Button>
              <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setRecording(true)}>
                <Keyboard aria-hidden="true" /> Record keys
              </Button>
            </div>
          )}
        </div>
        <EditorFooter unlocked={props.unlocked} busy={disabled} changed={changed} saved={saving.saved}
          onUndo={() => { setDraft(null); saving.changed() }} onUnlock={props.onUnlock}
          onSave={() => void saving.save(async () => {
            set(await writeMacros(device, memory, macros))
            setDraft(null)
          })} />
      </div>
    </div>
  </div>
}

function QmkSettingsEditor(props: Connected) {
  const { device } = props
  const { state, set, retry } = useData(device, readQmkSettings)
  const [draft, setDraft] = useState<Record<number, number | string>>({})
  const saving = useSave(props)
  const disabled = props.busy || saving.working
  if (state.kind !== "ready") return <DataState state={state} onRetry={retry} />
  const values = state.value
  const tabs = qmkTabs.map((tab) => ({ ...tab, fields: tab.fields.filter(({ qsid }) => Object.hasOwn(values, qsid)) }))
    .filter((tab) => tab.fields.length > 0)
  if (tabs.length === 0) return <EmptyEditor text="This firmware does not expose QMK settings over Vial." />
  const changed = Object.entries(draft).some(([id, value]) => value === "" || values[Number(id)] !== Number(value))
  const change = (id: number, value: number | string) => {
    setDraft((previous) => ({ ...previous, [id]: value }))
    saving.changed()
  }
  return <div className={sectionClass}>
    <Tabs defaultValue={tabs[0].name} className="gap-0">
      <div className="settings-tabbar">
        <TabsList aria-label="QMK settings groups" className="settings-tabs">
          {tabs.map(({ name }) => <TabsTrigger key={name} value={name}>{name}</TabsTrigger>)}
        </TabsList>
      </div>
      {tabs.map((tab) => (
      <TabsContent key={tab.name} value={tab.name} className="editor-fields">
        <div className="divide-y divide-border/60">
          {tab.fields.map((field) => {
            const value = draft[field.qsid] ?? values[field.qsid]
            const id = field.type === "boolean" ? `qmk-${field.qsid}-${field.bit}` : `qmk-${field.qsid}`
            return <div key={id} className="flex min-h-13 items-center justify-between gap-4 py-2.5">
              <label htmlFor={id} className="text-sm font-semibold">{field.title}</label>
              {field.type === "boolean" ? (
                <Switch id={id} checked={(Number(value) & (1 << field.bit)) !== 0} disabled={disabled}
                  onCheckedChange={(checked) => change(field.qsid, (checked ? Number(value) | (1 << field.bit) : Number(value) & ~(1 << field.bit)) >>> 0)} />
              ) : (
                <Input id={id} type="number" min={field.min} max={field.max} value={value}
                  disabled={disabled} className="w-24 shrink-0 font-mono" onChange={(event) => change(field.qsid, event.target.value)} />
              )}
            </div>
          })}
        </div>
      </TabsContent>
      ))}
    </Tabs>
    <EditorFooter unlocked={props.unlocked} busy={disabled} changed={changed} saved={saving.saved} onUnlock={props.onUnlock}
      onUndo={() => { setDraft({}); saving.changed() }}
      onSave={() => void saving.save(async () => {
        const writes: Record<number, number> = {}
        for (const { fields } of tabs) {
          for (const field of fields) {
            const value = draft[field.qsid]
            if (value === undefined) continue
            const number = Number(value)
            if (field.type === "integer" && (value === "" || !Number.isInteger(number) || number < field.min || number > field.max)) {
              throw new Error(`${field.title} must be a whole number between ${field.min} and ${field.max}.`)
            }
            if (number !== values[field.qsid]) writes[field.qsid] = number
          }
        }
        await writeQmkSettings(device, writes)
        set({ ...values, ...writes })
        setDraft({})
      })} />
  </div>
}

export function AdvancedPanel({ device, ...props }: AdvancedProps) {
  if (!device) return <EmptyEditor text="Connect your MIX to read these settings." />
  switch (props.tab) {
    case "macros": return <MacroEditor {...props} device={device} key="macros" />
    case "qmk-settings": return <QmkSettingsEditor {...props} device={device} key="qmk-settings" />
    default: return <DynamicEditor {...props} tab={props.tab} device={device} key={props.tab} />
  }
}
