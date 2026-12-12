// SPDX-License-Identifier: GPL-2.0-or-later
import { useEffect, useRef, useState } from "react"
import { ArrowDownToLine, ArrowUp, ArrowUpFromLine, Fingerprint, MousePointer2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  exportMixSettings,
  importMixSettings,
  mixFields,
  mixPreset,
  readMixSettings,
  readMixStatus,
  validateMixValues,
  writeMixSettings,
  zoneRectangle,
} from "@/lib/mix"
import type { MixField, MixSnapshot, MixStatus, MixValues } from "@/lib/mix"
import type { VialDevice } from "@/lib/vial"

const sectionNames = {
  Pointer: "Pointer",
  "Typing protection": "Typing protection",
  Clicking: "Clicking",
  Precision: "Precision",
  Scrolling: "Scrolling",
  "Automatic Mouse Layer": "Mouse layer",
}

const sections = Object.entries(sectionNames).map(([name, label]) => ({
  name,
  label,
  fields: mixFields.filter((field) => field.group === name),
}))

const prerequisites: Readonly<Record<string, readonly string[]>> = {
  right_zone: ["tap", "right"],
  right_size: ["tap", "right"],
  middle_zone: ["tap", "middle"],
  middle_size: ["tap", "middle"],
  double_ms: ["tap", "drag"],
  left: ["tap"],
  right: ["tap"],
  middle: ["tap"],
  tap_ms: ["tap"],
  tap_move: ["tap"],
  drag: ["tap"],
  scroll_mode: ["scroll"],
  scroll_speed: ["scroll"],
  scroll_width: ["scroll"],
  natural: ["scroll"],
  horizontal: ["scroll"],
  scroll_accel: ["scroll"],
  typing_delay: ["typing"],
}

const fieldHelp: Readonly<Record<string, string>> = {
  enabled: "Turns the sensor on or off. Mapped mouse buttons still work.",
  speed: "Sets how far the pointer travels when you move your finger.",
  sensitivity: "Controls how easily the sensor detects contact. Changing it resets the current touch.",
  acceleration: "Moves the pointer farther when you swipe faster.",
  smoothing: "Reduces small fluctuations in pointer movement.",
  deadzone: "Ignores tiny movements until they add up to this distance.",
  rotation: "Rotates pointer movement and the click and scroll zones together.",
  base_mask: "Choose which default layers can activate the mouse layer.",
}

type TrackpadPanelProps = {
  device: VialDevice | null
  unlocked: boolean
  onUnlock: () => void
  busy: boolean
  onError: (message: string) => void
  onEditLayer?: (layer: number) => void
  onBusyChange?: (busy: boolean) => void
}

type Editor =
  | { kind: "failed"; device: VialDevice; message: string }
  | { kind: "ready"; device: VialDevice; saved: MixSnapshot; draft: MixValues }

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "The Trackpad request failed."
}

type FieldProps = {
  field: MixField
  value: number
  change: (value: number) => void
  disabled: boolean
}

function RangeField({ field, value, change, disabled }: FieldProps) {
  const [entry, setEntry] = useState<string | null>(null)
  const parsed = Number(entry)
  const valid = entry !== null && entry.trim() !== "" && Number.isInteger(parsed) && parsed >= field.min && parsed <= field.max
  const help = `mix-hint-${field.name}`
  const position = ((value - field.min) / (field.max - field.min)) * 100

  return (
    <div className="trackpad-range-control">
      <input
        aria-label={`${field.title} slider`}
        aria-describedby={help}
        type="range"
        min={field.min}
        max={field.max}
        value={value}
        disabled={disabled}
        onChange={(event) => change(event.currentTarget.valueAsNumber)}
        className="trackpad-range"
        style={{ background: `linear-gradient(to right, var(--amber) ${position}%, var(--color-input) ${position}%)` }}
      />
      <Input
        id={`mix-${field.name}`}
        aria-describedby={help}
        aria-invalid={entry !== null && !valid}
        type="number"
        min={field.min}
        max={field.max}
        value={entry ?? value}
        disabled={disabled}
        onFocus={() => setEntry(String(value))}
        onChange={(event) => setEntry(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur()
        }}
        onBlur={() => {
          if (valid) change(parsed)
          setEntry(null)
        }}
        className="w-20 px-2 text-right font-mono tabular-nums"
      />
    </div>
  )
}

function FieldControl({ field, value, change, disabled }: FieldProps) {
  const id = `mix-${field.name}`
  const help = `mix-hint-${field.name}`
  const binary = field.min === 0 && field.max === 1 && !field.choices
  const description = fieldHelp[field.name] ?? field.tooltip

  return (
    <div className={`trackpad-field${binary ? " trackpad-field-switch" : ""}`}>
      <div>
        <label id={`${id}-label`} htmlFor={field.name === "base_mask" ? undefined : id} className="text-sm font-semibold text-foreground">
          {field.name === "base_mask" ? "Allowed base layers" : field.title}
        </label>
        <p id={help} className="trackpad-field-help" hidden={!description}>{description}</p>
      </div>
      {binary ? (
        <Switch id={id} aria-describedby={help} checked={value === 1} disabled={disabled} onCheckedChange={(checked) => change(checked ? 1 : 0)} />
      ) : (
        <div className="min-w-0">
          {field.choices ? (
            <select
              id={id}
              aria-describedby={help}
              disabled={disabled}
              value={value}
              onChange={(event) => change(Number(event.currentTarget.value))}
              className="h-9 w-full rounded-md border border-input bg-input/30 px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-50"
            >
              {field.choices.map((choice, index) => <option key={choice} value={index + field.min}>{choice}</option>)}
            </select>
          ) : field.name === "base_mask" ? (
            <div role="group" aria-labelledby={`${id}-label`} aria-describedby={help} className="flex flex-wrap gap-1">
              {Array.from({ length: 16 }, (_, layer) => {
                const bit = 1 << layer
                const selected = (value & bit) !== 0
                return (
                  <Button
                    key={layer}
                    type="button"
                    size="sm"
                    variant={selected ? "default" : "outline"}
                    disabled={disabled || (selected && value === bit)}
                    aria-label={`Base layer ${layer}`}
                    aria-pressed={selected}
                    onClick={() => change(value ^ bit)}
                    className="size-8 p-0 text-xs tabular-nums"
                  >
                    {layer}
                  </Button>
                )
              })}
            </div>
          ) : (
            <RangeField field={field} value={value} change={change} disabled={disabled} />
          )}
        </div>
      )}
    </div>
  )
}

function TrackpadPreview({ values, status }: { values: MixValues; status: MixStatus | null }) {
  const zones = [
    { name: "Right click", enabled: !!(values.enabled && values.tap && values.right), zone: values.right_zone, size: values.right_size, color: "var(--zone-right)" },
    { name: "Middle click", enabled: !!(values.enabled && values.tap && values.middle), zone: values.middle_zone, size: values.middle_size, color: "var(--zone-middle)" },
  ].filter((zone) => zone.enabled)
  const scrollEnabled = !!(values.enabled && values.scroll && values.scroll_mode)
  const circle = scrollEnabled && values.scroll_mode === 1
  const edge = scrollEnabled && values.scroll_mode >= 2
  const left = values.scroll_mode === 2
  const rotation = [0, 90, 180, 270][values.rotation]
  const scrollStyle = circle ? { inset: 0, borderWidth: `${values.scroll_width * .5}cqi` }
    : { width: `${values.scroll_width}%`, left: left ? 0 : undefined, right: left ? undefined : 0 }
  const active = status?.dragging ? "Dragging" : status?.scrolling ? "Scrolling" : status?.touch ? "Touch detected" : null

  return (
    <section className="surface p-5" aria-labelledby="trackpad-preview-heading">
      <h3 id="trackpad-preview-heading" className="text-base font-bold">Trackpad preview</h3>
      <div className="zone-preview">
        <div className="zone-orientation"><ArrowUp aria-hidden="true" /> Screen up</div>
        <div className="zone-pad" data-touch={!!active || undefined} data-disabled={!values.enabled || undefined}>
          <div className="zone-face" role="img" aria-label="Staged click and scroll zones on the circular trackpad">
            {(circle || edge) && <div className={circle ? "zone-scroll-ring" : "zone-scroll-edge"} style={scrollStyle} />}
            {zones.map(({ name, zone, size, color }) => {
              const { left, top, right, bottom } = zoneRectangle(zone, size)
              return <div key={name} className="zone-action" style={{
                left: `${left * 100 / 1024}%`, top: `${top * 100 / 1024}%`, width: `${(right - left) * 100 / 1024}%`,
                height: `${(bottom - top) * 100 / 1024}%`, color,
              }} />
            })}
            <div className="zone-center">
              {active ? <Fingerprint aria-hidden="true" /> : <MousePointer2 aria-hidden="true" />}
              <span>{active || (values.enabled ? "Pointer area" : "Sensor off")}</span>
            </div>
          </div>
        </div>
      </div>
      <ul className="zone-legend">
        {zones.map(({ name, color }) => (
          <li key={name}><span style={{ background: color }} />{name}</li>
        ))}
        {scrollEnabled && <li><span style={{ background: "var(--amber)" }} />{circle ? "Scroll ring" : left ? "Left scroll edge" : "Right scroll edge"}</li>}
      </ul>
      <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
        Rotation {rotation}°{values.invert_x ? " · X inverted" : ""}{values.invert_y ? " · Y inverted" : ""}
      </p>
    </section>
  )
}

function StatusCard({ status, dirty }: { status: MixStatus | null; dirty: boolean }) {
  const save = status?.saveFailed ? "Save verification failed" : status?.pending ? "Waiting for idle" : status ? "Saved on connected half" : "Waiting for status"
  return (
    <section className="surface p-5" aria-labelledby="trackpad-status-heading">
      <h3 id="trackpad-status-heading" className="text-base font-bold">Keyboard status</h3>
      <dl className="mt-3 space-y-3 text-sm">
        <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Save</dt><dd>{save}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Split</dt><dd>{status ? status.synchronized ? "Synchronized" : "Pending or disconnected" : "Unknown"}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Mouse layer</dt><dd>{status ? status.automatic ? `Active · ${status.layer}` : `Inactive · target ${status.layer}` : "Unknown"}</dd></div>
        {status?.calibrating && <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Sensor</dt><dd>Calibrating</dd></div>}
      </dl>
      {dirty && <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">Your edits are staged in this browser.</p>}
    </section>
  )
}

function downloadMixSettings(values: MixValues) {
  const url = URL.createObjectURL(new Blob([exportMixSettings(values)], { type: "application/json" }))
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = "trackpad.mix.json"
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function TrackpadPanel({ device, unlocked, onUnlock, busy, onError, onEditLayer, onBusyChange }: TrackpadPanelProps) {
  const [editor, setEditor] = useState<Editor | null>(null)
  const [sectionName, setSectionName] = useState("Pointer")
  const [status, setStatus] = useState<{ device: VialDevice; value: MixStatus } | null>(null)
  const [activity, setActivity] = useState<"apply" | "import" | null>(null)
  const [layerReview, setLayerReview] = useState<{ device: VialDevice; layer: number; values: number[] } | null>(null)
  const [feedback, setFeedback] = useState("")
  const operation = useRef(false)
  const activeDevice = useRef<VialDevice | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const current = editor?.device === device ? editor : null
  const ready = current?.kind === "ready" ? current : null
  const pendingLoad = !current

  useEffect(() => {
    activeDevice.current = device
    return () => { activeDevice.current = null }
  }, [device])

  useEffect(() => {
    if (!device?.info.trackpad || busy || !pendingLoad) return
    let disposed = false
    void readMixSettings(device).then(
      (snapshot) => {
        if (!disposed) {
          setEditor({ kind: "ready", device, saved: snapshot, draft: snapshot.values })
          setFeedback("")
        }
      },
      (error: unknown) => {
        if (!disposed) setEditor({ kind: "failed", device, message: messageOf(error) })
      },
    )
    return () => { disposed = true }
  }, [busy, device, pendingLoad])

  const readyDevice = ready?.device ?? null
  useEffect(() => {
    if (!readyDevice || busy || activity) return
    let disposed = false
    let timer = 0
    const poll = async () => {
      if (!operation.current) {
        try {
          const value = await readMixStatus(readyDevice)
          if (!disposed) setStatus({ device: readyDevice, value })
        } catch {
          if (!disposed) setStatus(null)
        }
      }
      if (!disposed) timer = window.setTimeout(() => void poll(), 1500)
    }
    void poll()
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [activity, busy, readyDevice])

  const targetLayer = sectionName === "Automatic Mouse Layer" && ready?.draft.auto ? ready.draft.layer : null
  useEffect(() => {
    if (!readyDevice || targetLayer === null || busy || activity) return
    let disposed = false
    void readyDevice.readKeymap(targetLayer).then(
      (values) => { if (!disposed) setLayerReview({ device: readyDevice, layer: targetLayer, values }) },
      () => { if (!disposed) setLayerReview(null) },
    )
    return () => { disposed = true }
  }, [activity, busy, readyDevice, targetLayer])

  if (!device) return (
    <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-sm text-muted-foreground">
      Connect your MIX to read its Trackpad settings.
    </div>
  )
  if (!device.info.trackpad) return (
    <div className="rounded-2xl border border-border bg-card p-8">
      <h3 className="font-semibold">MIX Enhanced firmware required</h3>
      <p className="mt-2 text-sm text-muted-foreground">The connected firmware supports Vial keymaps. Trackpad settings are available with MIX Enhanced.</p>
    </div>
  )
  if (current?.kind === "failed") return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <p role="alert" className="text-sm">{current.message}</p>
      <Button type="button" className="mt-3" variant="outline" disabled={busy} onClick={() => setEditor(null)}>Try again</Button>
    </div>
  )
  if (!ready) return <p role="status" className="p-6 text-sm text-muted-foreground">{busy ? "Waiting for the keyboard…" : "Reading Trackpad settings…"}</p>

  const dirty = mixFields.some(({ name }) => ready.draft[name] !== ready.saved.values[name])
  const disabled = busy || activity !== null
  const section = sections.find(({ name }) => name === sectionName) ?? sections[0]
  const deviceStatus = status?.device === device ? status.value : null

  function stage(values: MixValues | ((draft: MixValues) => MixValues), message: string) {
    setEditor((previous) => previous?.kind === "ready" && previous.device === device
      ? { ...previous, draft: typeof values === "function" ? values(previous.draft) : values }
      : previous)
    setFeedback(message)
  }

  async function apply() {
    if (!ready || !device || operation.current || disabled || !dirty) return
    if (!unlocked) {
      onUnlock()
      return
    }
    operation.current = true
    setActivity("apply")
    onBusyChange?.(true)
    setFeedback("")
    try {
      const confirmed = await writeMixSettings(device, ready.saved, ready.draft)
      if (activeDevice.current === device) {
        setEditor({ kind: "ready", device, saved: confirmed, draft: confirmed.values })
        setFeedback("Settings applied. Check keyboard status for flash save completion.")
      }
    } catch (error) {
      if (activeDevice.current === device) {
        const message = messageOf(error)
        setFeedback(message)
        onError(message)
      }
    } finally {
      operation.current = false
      setActivity(null)
      onBusyChange?.(false)
    }
  }

  async function importFile(file: File | undefined) {
    if (!file || !ready || !device || disabled || operation.current) return
    operation.current = true
    setActivity("import")
    try {
      if (file.size > 1024 * 1024) throw new Error("Choose a Trackpad settings file under 1 MiB.")
      const text = await file.text()
      if (activeDevice.current !== device) return
      stage(importMixSettings(text, ready.draft), "Imported settings are ready to apply.")
    } catch (error) {
      if (activeDevice.current === device) onError(messageOf(error))
    } finally {
      operation.current = false
      setActivity(null)
    }
  }

  let validation = ""
  try {
    validateMixValues(ready.draft)
  } catch (error) {
    validation = messageOf(error)
  }
  const targetKeys = layerReview?.device === device && layerReview.layer === targetLayer ? layerReview.values : null

  return (
    <div className="trackpad-layout">
      <div className="surface min-w-0 overflow-hidden">
        <div className="trackpad-toolbar">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => stage(mixPreset("default"), "Manufacturer preset staged.")}>Manufacturer preset</Button>
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => stage(mixPreset("enhanced"), "Programming preset staged.")}>Programming preset</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input ref={inputRef} className="hidden" type="file" accept=".mix.json,application/json" onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ""
              void importFile(file)
            }} />
            <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => inputRef.current?.click()}><ArrowUpFromLine />Import settings</Button>
            <Button type="button" variant="ghost" size="sm" disabled={disabled || !!validation} onClick={() => downloadMixSettings(ready.draft)}><ArrowDownToLine />Export settings</Button>
          </div>
        </div>
        <Tabs value={sectionName} onValueChange={setSectionName} className="gap-0">
          <div className="settings-tabbar">
            <TabsList aria-label="Trackpad setting groups" className="settings-tabs">
              {sections.map(({ name, label }) => <TabsTrigger key={name} value={name}>{label}</TabsTrigger>)}
            </TabsList>
          </div>
        <TabsContent value={sectionName} className="trackpad-settings">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">{section.name}</h2>
            {targetLayer !== null && onEditLayer && (
              <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onEditLayer(targetLayer)}>
                Edit layer {targetLayer}
              </Button>
            )}
          </div>
          {targetKeys && (
            <div className="mt-3 space-y-1 text-xs text-muted-foreground" aria-live="polite">
              {!targetKeys.some((code) => code >= 0xd1 && code <= 0xd8) && (
                <p>Layer {targetLayer} has no directly mapped mouse buttons.</p>
              )}
              {targetKeys.some((code) => code === 0x7c00 || code === 0x7c03) && (
                <p>Layer {targetLayer} includes a bootloader or EEPROM reset key.</p>
              )}
            </div>
          )}
          <div className="mt-2 divide-y divide-border/70">
            {section.fields.map((field) => (
                <FieldControl
                  key={field.name}
                  field={field}
                  value={ready.draft[field.name]}
                  disabled={
                    disabled ||
                    (section.name === "Automatic Mouse Layer" && field.name !== "auto" && !ready.draft.auto) ||
                    !!prerequisites[field.name]?.some((name) => !ready.draft[name])
                  }
                  change={(value) => stage((draft) => ({ ...draft, [field.name]: value }), "")}
                />
            ))}
          </div>
        </TabsContent>
        </Tabs>
        <div className="trackpad-toolbar trackpad-footer">
          <p role={validation ? "alert" : "status"} className={`max-w-[52ch] text-xs ${validation ? "text-destructive" : "text-muted-foreground"}`}>
            {validation || feedback || (dirty ? "Unsaved changes" : "Settings match the keyboard")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {dirty ? (
              <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => stage(ready.saved.values, "Edits discarded.")}>Discard edits</Button>
            ) : (
              <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => setEditor(null)}>Refresh</Button>
            )}
            <Button type="button" size="sm" disabled={disabled || !dirty || !!validation} onClick={() => void apply()}>
              {activity === "apply" ? "Applying…" : unlocked ? "Apply and save" : "Unlock to apply"}
            </Button>
          </div>
        </div>
      </div>
      <aside className="trackpad-aside">
        <TrackpadPreview values={ready.draft} status={deviceStatus} />
        <StatusCard status={deviceStatus} dirty={dirty} />
      </aside>
    </div>
  )
}
