// SPDX-License-Identifier: GPL-2.0-or-later
import settings from "@/data/vial-qmk-settings.json"
import { formatKeycode, parseKeycode } from "@/lib/keycodes"
import { decodeMacros, encodeMacros, exportMacro, importMacro } from "@/lib/vial-macros"
import type { Macro } from "@/lib/vial-macros"
import type { VialDevice } from "@/lib/vial"

const VIAL = 0xfe
const DYNAMIC = 0x0d
const CHUNK = 28

export type DynamicTab = "tap-dance" | "combos" | "key-overrides" | "alt-repeat"
export type AdvancedTab = DynamicTab | "macros" | "qmk-settings"

type BitLabels = ReadonlyArray<readonly [number, string]>
type EntryField = { id: string; label: string; width: 1 | 2 } & (
  { kind: "key" | "number" | "layers" | "modifiers" } | { kind: "options"; bits: BitLabels }
)
interface EntrySpec {
  title: string
  backup: string
  countByte: number
  op: number
  shape: "tuple" | "object"
  fields: EntryField[]
}

const key = (id: string, label: string): EntryField => ({ id, label, width: 2, kind: "key" })
const modifiers = (id: string, label: string): EntryField => ({ id, label, width: 1, kind: "modifiers" })

export const dynamicEntries: Record<DynamicTab, EntrySpec> = {
  "tap-dance": {
    title: "Tap dance", backup: "tap_dance", countByte: 0, op: 1, shape: "tuple",
    fields: [
      key("tap", "Tap"), key("hold", "Hold"), key("double", "Double tap"),
      key("tap_hold", "Tap then hold"), { id: "term", label: "Tapping term (ms)", width: 2, kind: "number" },
    ],
  },
  combos: {
    title: "Combos", backup: "combo", countByte: 1, op: 3, shape: "tuple",
    fields: [
      key("first", "Key 1"), key("second", "Key 2"), key("third", "Key 3"),
      key("fourth", "Key 4"), key("output", "Output"),
    ],
  },
  "key-overrides": {
    title: "Key overrides", backup: "key_override", countByte: 2, op: 5, shape: "object",
    fields: [
      key("trigger", "Trigger"), key("replacement", "Replacement"),
      { id: "layers", label: "Layers", width: 2, kind: "layers" },
      modifiers("trigger_mods", "Required modifiers"),
      modifiers("negative_mod_mask", "Excluded modifiers"),
      modifiers("suppressed_mods", "Suppressed modifiers"),
      { id: "options", label: "Options", width: 1, kind: "options", bits: [
        [7, "Enabled"], [0, "Trigger key press"], [1, "Required modifier press"],
        [2, "Excluded modifier release"], [3, "Allow any required modifier"],
        [4, "Keep trigger released"], [5, "Keep active on another key press"],
      ] },
    ],
  },
  "alt-repeat": {
    title: "Alternate repeat", backup: "alt_repeat_key", countByte: 3, op: 7, shape: "object",
    fields: [
      key("keycode", "Key"), key("alt_keycode", "Alternate key"),
      modifiers("allowed_mods", "Allowed modifiers"),
      { id: "options", label: "Options", width: 1, kind: "options", bits: [
        [3, "Enabled"], [0, "Use as default alternate"], [1, "Bidirectional"],
        [2, "Ignore modifier handedness"],
      ] },
    ],
  },
}

type QmkField =
  | { type: "boolean"; qsid: number; title: string; width: number; bit: number }
  | { type: "integer"; qsid: number; title: string; width: number; min: number; max: number }

export const qmkTabs = settings.tabs.map(({ name, fields }) => ({
  name,
  fields: fields.map<QmkField>((field) => {
    if (field.type === "boolean") {
      return { type: "boolean", qsid: field.qsid, title: field.title, width: field.width ?? 1, bit: field.bit ?? 0 }
    }
    if (field.type === "integer" && "min" in field && "max" in field && field.width !== undefined) {
      return { type: "integer", qsid: field.qsid, title: field.title, width: field.width, min: field.min, max: field.max }
    }
    throw new Error("Unsupported pinned Vial setting definition.")
  }),
}))

const qmkWidths = new Map(qmkTabs.flatMap((tab) => tab.fields.map((field) => [field.qsid, field.width] as const)))

function integer(value: unknown, max: number, label: string) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) {
    throw new Error(`${label} must be a whole number between 0 and ${max}.`)
  }
  return value
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`)
  }
  return Object.fromEntries(Object.entries(value))
}

function array(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`)
  return value
}

function le(value: number, width: number) {
  return Array.from({ length: width }, (_, index) => (value >>> (index * 8)) & 255)
}

function fromLe(bytes: Uint8Array, offset: number, width: number) {
  let number = 0
  for (let index = 0; index < width; index++) number += bytes[offset + index] * 256 ** index
  return number
}

function accepted(reply: Uint8Array, action: string) {
  if (reply[0] !== 0) throw new Error(`The keyboard rejected ${action}.`)
}

export async function readDynamicCounts(device: VialDevice): Promise<Record<DynamicTab, number>> {
  if (device.info.vialProtocol < 4) {
    return { "tap-dance": 0, combos: 0, "key-overrides": 0, "alt-repeat": 0 }
  }
  const reply = await device.request([VIAL, DYNAMIC, 0x00])
  if (reply[0] === VIAL || reply[0] === 255) throw new Error("The keyboard did not report its dynamic entries.")
  return {
    "tap-dance": reply[0],
    combos: reply[1],
    "key-overrides": device.info.vialProtocol >= 5 ? reply[2] : 0,
    "alt-repeat": device.info.vialProtocol >= 6 ? reply[3] : 0,
  }
}

export async function readDynamicEntry(device: VialDevice, tab: DynamicTab, index: number) {
  const spec = dynamicEntries[tab]
  const reply = await device.request([VIAL, DYNAMIC, spec.op, index])
  accepted(reply, `${spec.title.toLowerCase()} slot ${index}`)
  let offset = 1
  return spec.fields.map(({ width }) => {
    const value = fromLe(reply, offset, width)
    offset += width
    return value
  })
}

export async function writeDynamicEntry(device: VialDevice, tab: DynamicTab, index: number, values: readonly number[]) {
  const spec = dynamicEntries[tab]
  const payload = spec.fields.flatMap((field, fieldIndex) =>
    le(integer(values[fieldIndex], 256 ** field.width - 1, field.label), field.width),
  )
  await device.assertUnlocked()
  const reply = await device.request([VIAL, DYNAMIC, spec.op + 1, index, ...payload])
  accepted(reply, `${spec.title.toLowerCase()} slot ${index}`)
  const readback = await readDynamicEntry(device, tab, index)
  if (readback.some((value, position) => value !== values[position])) {
    throw new Error("The keyboard returned a different value. Reload this editor before you try again.")
  }
}

export interface MacroMemory {
  count: number
  capacity: number
  interrupted: boolean
  macros: Macro[]
}

async function macroLimits(device: VialDevice) {
  const count = await device.request([0x0c])
  const capacity = await device.request([0x0d])
  if (count[0] !== 0x0c || capacity[0] !== 0x0d) throw new Error("The keyboard did not report its macro memory.")
  return { count: count[1], capacity: (capacity[1] << 8) | capacity[2] }
}

export async function readMacros(device: VialDevice): Promise<MacroMemory> {
  const limits = await macroLimits(device)
  const { count, capacity } = limits
  if (count === 0 || capacity === 0) return { ...limits, interrupted: false, macros: [] }
  const bytes = new Uint8Array(capacity)
  for (let offset = 0; offset < capacity; offset += CHUNK) {
    const size = Math.min(CHUNK, capacity - offset)
    const reply = await device.request([0x0e, offset >>> 8, offset & 255, size])
    if (reply[0] !== 0x0e || reply[1] !== (offset >>> 8) || reply[2] !== (offset & 255) || reply[3] !== size) {
      throw new Error("The keyboard returned an invalid macro buffer response.")
    }
    bytes.set(reply.subarray(4, 4 + size), offset)
  }
  const interrupted = bytes[capacity - 1] !== 0
  if (interrupted) {
    try {
      return { ...limits, interrupted, macros: decodeMacros(bytes, count, device.info.vialProtocol) }
    } catch {
      return { ...limits, interrupted, macros: Array.from({ length: count }, () => []) }
    }
  }
  return { ...limits, interrupted, macros: decodeMacros(bytes, count, device.info.vialProtocol) }
}

export function prepareMacroBytes(macros: Macro[], memory: Pick<MacroMemory, "count" | "capacity">, protocol: number) {
  if (macros.length !== memory.count) throw new Error("Macro slots do not match this keyboard.")
  const bytes = encodeMacros(macros, protocol)
  if (bytes.length > memory.capacity) {
    throw new Error(`Macros use ${bytes.length} bytes. This keyboard has ${memory.capacity} bytes available.`)
  }
  return bytes
}

async function writeMacroBytes(device: VialDevice, capacity: number, bytes: Uint8Array) {
  await device.assertUnlocked()
  const send = async (offset: number, values: Uint8Array) => {
    const request = [0x0f, offset >>> 8, offset & 255, values.length, ...values]
    const reply = await device.request(request)
    if (request.some((value, index) => reply[index] !== value)) {
      throw new Error("The keyboard rejected a macro buffer write.")
    }
  }
  const sentinelOffset = capacity - 1
  await send(sentinelOffset, Uint8Array.of(255))
  const end = Math.min(bytes.length, sentinelOffset)
  for (let offset = 0; offset < end; offset += CHUNK) {
    await send(offset, bytes.subarray(offset, Math.min(end, offset + CHUNK)))
  }
  await send(sentinelOffset, Uint8Array.of(0))
  const readback = await readMacros(device)
  const returned = encodeMacros(readback.macros, device.info.vialProtocol)
  if (readback.interrupted || returned.length !== bytes.length || returned.some((value, index) => value !== bytes[index])) {
    throw new Error("The saved macro buffer did not match. Reload before you try again.")
  }
  return readback
}

export function writeMacros(device: VialDevice, memory: MacroMemory, macros: Macro[]) {
  return writeMacroBytes(device, memory.capacity, prepareMacroBytes(macros, memory, device.info.vialProtocol))
}

async function queryQmkSettings(device: VialDevice) {
  const ids = new Set<number>()
  if (device.info.vialProtocol < 4) return ids
  let cursor = 0
  for (let round = 0; round < 128; round++) {
    const reply = await device.request([VIAL, 0x09, ...le(cursor, 2)])
    let highest = cursor
    for (let index = 0; index < reply.length; index += 2) {
      const id = fromLe(reply, index, 2)
      if (id === 0xffff) return ids
      if (id <= cursor) throw new Error("The keyboard returned an invalid QMK settings page.")
      if (qmkWidths.has(id)) ids.add(id)
      highest = Math.max(highest, id)
    }
    if (highest === cursor) break
    cursor = highest
  }
  throw new Error("The keyboard did not finish listing its QMK settings.")
}

export async function readQmkSettings(device: VialDevice): Promise<Record<number, number>> {
  const values: Record<number, number> = {}
  for (const id of await queryQmkSettings(device)) {
    const width = qmkWidths.get(id)
    if (!width) continue
    const reply = await device.request([VIAL, 0x0a, ...le(id, 2)])
    accepted(reply, `QMK setting ${id}`)
    values[id] = fromLe(reply, 1, width)
  }
  return values
}

export async function writeQmkSettings(device: VialDevice, entries: Record<number, number>) {
  const writes = Object.entries(entries).map(([idText, value]) => {
    const id = Number(idText)
    const width = qmkWidths.get(id)
    if (!width) throw new Error(`Unknown QMK setting ${idText}.`)
    return { id, width, value: integer(value, 256 ** width - 1, `QMK setting ${id}`) }
  })
  if (writes.length === 0) return
  await device.assertUnlocked()
  for (const { id, width, value } of writes) {
    const reply = await device.request([VIAL, 0x0b, ...le(id, 2), ...le(value, width)])
    accepted(reply, `QMK setting ${id}`)
    const readback = await device.request([VIAL, 0x0a, ...le(id, 2)])
    accepted(readback, `reading QMK setting ${id}`)
    if (fromLe(readback, 1, width) !== value) {
      throw new Error(`QMK setting ${id} did not match after saving. Reload before you try again.`)
    }
  }
}

function exportEntry(spec: EntrySpec, values: number[]) {
  const payload = spec.fields.map((field, index) => field.kind === "key" ? formatKeycode(values[index]) : values[index])
  return spec.shape === "tuple"
    ? payload
    : Object.fromEntries(spec.fields.map((field, index) => [field.id, payload[index]]))
}

function importEntry(spec: EntrySpec, data: unknown) {
  const record = spec.shape === "object" ? object(data, spec.title) : null
  const values = record ? spec.fields.map(({ id }) => record[id]) : array(data, spec.title)
  if (values.length !== spec.fields.length) throw new Error(`Invalid ${spec.title.toLowerCase()} entry.`)
  return spec.fields.map((field, index) => {
    const value = values[index]
    if (field.kind === "key" && typeof value === "string") return parseKeycode(value)
    return integer(value, 256 ** field.width - 1, field.label)
  })
}

export async function readAdvancedBackup(device: VialDevice): Promise<Record<string, unknown>> {
  const macro = await readMacros(device)
  if (macro.interrupted) throw new Error("The keyboard has an interrupted macro write. Repair it in Macros before backing up.")
  const backup: Record<string, unknown> = {
    macro: macro.macros.map(exportMacro),
    settings: await readQmkSettings(device),
  }
  const counts = await readDynamicCounts(device)
  for (const tab of dynamicTabs) {
    const spec = dynamicEntries[tab]
    const entries = []
    for (let index = 0; index < counts[tab]; index++) {
      entries.push(exportEntry(spec, await readDynamicEntry(device, tab, index)))
    }
    backup[spec.backup] = entries
  }
  return backup
}

const dynamicTabs = ["tap-dance", "combos", "key-overrides", "alt-repeat"] as const

export async function prepareAdvancedRestore(device: VialDevice, backup: Record<string, unknown>): Promise<() => Promise<void>> {
  const writes: Array<() => Promise<void>> = []
  if (backup.macro !== undefined && backup.macro !== null) {
    const limits = await macroLimits(device)
    const imported = array(backup.macro, "Macros").map(importMacro)
    if (imported.length > limits.count) throw new Error(`This keyboard has ${limits.count} macro slots.`)
    const macros = Array.from({ length: limits.count }, (_, index) => imported[index] ?? [])
    if (limits.count > 0) {
      const bytes = prepareMacroBytes(macros, limits, device.info.vialProtocol)
      writes.push(async () => { await writeMacroBytes(device, limits.capacity, bytes) })
    }
  }
  const counts = await readDynamicCounts(device)
  for (const tab of dynamicTabs) {
    const spec = dynamicEntries[tab]
    const input = backup[spec.backup]
    if (input === undefined) continue
    const entries = array(input, spec.title).map((value) => importEntry(spec, value))
    if (entries.length > counts[tab]) {
      throw new Error(`This keyboard has ${counts[tab]} ${spec.title.toLowerCase()} slots.`)
    }
    entries.forEach((entry, index) => writes.push(() => writeDynamicEntry(device, tab, index, entry)))
  }
  if (backup.settings !== undefined) {
    const ids = await queryQmkSettings(device)
    const values: Record<number, number> = {}
    for (const [idText, value] of Object.entries(object(backup.settings, "QMK settings"))) {
      const id = Number(idText)
      const width = qmkWidths.get(id)
      if (!ids.has(id) || !width) throw new Error(`This keyboard does not support QMK setting ${idText}.`)
      values[id] = integer(value, 256 ** width - 1, `QMK setting ${idText}`)
    }
    writes.push(() => writeQmkSettings(device, values))
  }
  return async () => {
    for (const write of writes) await write()
  }
}
