// SPDX-License-Identifier: GPL-2.0-or-later
import type { VialDevice } from "@/lib/vial"
import schema from "../data/trackpad-fields.json" with { type: "json" }

export const mixFields = schema
export type MixField = (typeof mixFields)[number]
export type MixValues = Readonly<Record<string, number>>
export type MixSnapshot = { revision: number; values: MixValues }
export type MixStatus = {
  pending: boolean
  synchronized: boolean
  touch: boolean
  scrolling: boolean
  automatic: boolean
  layer: number
  dragging: boolean
  attenuation: number
  saveFailed: boolean
  calibrating: boolean
}

type MixConnection = Pick<VialDevice, "request" | "assertUnlocked"> & {
  info: Pick<VialDevice["info"], "trackpad">
}

const prefix = [0x7d, 0x4d, 0x58, 1]
const configSize = mixFields.length * 2
const chunkSize = 24
const writesInFlight = new WeakSet<MixConnection>()
const errors = [
  "",
  "This keyboard uses an unsupported Trackpad protocol.",
  "Unlock the keyboard before applying trackpad settings.",
  "The keyboard rejected an incomplete setting update.",
  "The keyboard rejected the settings. Check the click zones and ranges.",
  "This keyboard does not support the requested Trackpad command.",
  "Settings changed or the update expired. Refresh and try again.",
]

export function mixPreset(preset: "default" | "enhanced"): MixValues {
  return Object.fromEntries(mixFields.map((field) => [field.name, field[preset]]))
}

export function zoneRectangle(zone: number, size: number) {
  const width = Math.floor((size * 1024) / 100)
  const right = zone === 1 || zone === 3 || zone === 5
  const lower = zone === 2 || zone === 3
  return {
    left: right ? 1024 - width : 0,
    top: lower ? 1024 - width : 0,
    right: right ? 1024 : width,
    bottom: zone >= 4 || lower ? 1024 : width,
  }
}

export function validateMixValues(values: MixValues) {
  for (const { name, min, max, title } of mixFields) {
    const value = values[name]
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(`${title} must be between ${min} and ${max}.`)
    }
  }

  if (values.right && values.middle) {
    const right = zoneRectangle(values.right_zone, values.right_size)
    const middle = zoneRectangle(values.middle_zone, values.middle_size)
    if (
      right.left < middle.right &&
      middle.left < right.right &&
      right.top < middle.bottom &&
      middle.top < right.bottom
    ) {
      throw new Error("Right and middle click zones overlap. Choose separate positions or smaller zones.")
    }
  }

  return values
}

async function mixCommand(
  device: MixConnection,
  op: number,
  offset = 0,
  payload: Uint8Array = new Uint8Array(0),
  length = payload.length,
) {
  if (!device.info.trackpad) throw new Error("This firmware does not advertise MIX Trackpad settings.")
  const request = new Uint8Array(32)
  request.set([...prefix, op, 0, offset, length])
  request.set(payload, 8)
  const response = await device.request(request)
  if (response.length !== request.length || request.subarray(0, 5).some((byte, index) => byte !== response[index])) {
    throw new Error("The keyboard did not return a valid MIX Trackpad response.")
  }

  const status = response[5]
  if (status !== 0) throw new Error(errors[status] || "The keyboard rejected the Trackpad command.")
  if (response[7] > chunkSize || ((op === 1 || op === 2) && (response[6] !== offset || response[7] !== length))) {
    throw new Error("The keyboard returned an invalid setting offset or length.")
  }
  return response.slice(8, 8 + response[7])
}

async function mixRevision(device: MixConnection) {
  const info = await mixCommand(device, 0)
  if (info.length !== 8 || info[0] !== 1 || info[1] !== configSize || info[2] !== 16 || info[3] !== 1) {
    throw new Error("This keyboard uses an unsupported Trackpad settings schema.")
  }
  return new DataView(info.buffer, info.byteOffset, info.byteLength).getUint32(4, true)
}

export async function readMixSettings(device: MixConnection): Promise<MixSnapshot> {
  const revision = await mixRevision(device)
  const bytes = new Uint8Array(configSize)
  for (let offset = 0; offset < configSize; offset += chunkSize) {
    const length = Math.min(chunkSize, configSize - offset)
    const chunk = await mixCommand(device, 1, offset, undefined, length)
    bytes.set(chunk, offset)
  }
  if ((await mixRevision(device)) !== revision) {
    throw new Error("Trackpad settings changed while being read. Refresh and try again.")
  }
  const view = new DataView(bytes.buffer)
  const values = Object.fromEntries(mixFields.map((field, index) => [field.name, view.getUint16(index * 2, true)]))
  return { revision, values: validateMixValues(values) }
}

export async function writeMixSettings(
  device: MixConnection,
  snapshot: MixSnapshot,
  values: MixValues,
): Promise<MixSnapshot> {
  validateMixValues(values)
  if (writesInFlight.has(device)) throw new Error("A Trackpad update is already running.")
  writesInFlight.add(device)
  try {
    await device.assertUnlocked()
    if ((await mixRevision(device)) !== snapshot.revision) {
      throw new Error("Trackpad settings changed since they were opened. Refresh and try again.")
    }
    const bytes = new Uint8Array(configSize)
    const view = new DataView(bytes.buffer)
    mixFields.forEach((field, index) => view.setUint16(index * 2, values[field.name], true))
    for (let offset = 0; offset < configSize; offset += chunkSize) {
      await mixCommand(device, 2, offset, bytes.subarray(offset, offset + chunkSize))
    }
    const revision = new Uint8Array(4)
    new DataView(revision.buffer).setUint32(0, snapshot.revision, true)
    await mixCommand(device, 3, 0, revision)
    await mixCommand(device, 4)
    return await readMixSettings(device)
  } finally {
    writesInFlight.delete(device)
  }
}

export async function readMixStatus(device: MixConnection): Promise<MixStatus> {
  const status = await mixCommand(device, 6)
  if (status.length !== 10 || status[5] < 1 || status[5] > 15) {
    throw new Error("The keyboard returned invalid Trackpad status.")
  }
  return {
    pending: status[0] !== 0,
    synchronized: status[1] !== 0,
    touch: status[2] !== 0,
    scrolling: status[3] !== 0,
    automatic: status[4] !== 0,
    layer: status[5],
    dragging: status[6] !== 0,
    attenuation: status[7],
    saveFailed: status[8] !== 0,
    calibrating: status[9] !== 0,
  }
}

export function exportMixSettings(values: MixValues) {
  return JSON.stringify({ mix_trackpad: { protocol: 1, schema: 1, settings: validateMixValues(values) } }, null, 2)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function importMixSettings(text: string, current: MixValues): MixValues {
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    throw new Error("This file is not valid JSON.")
  }
  if (!isRecord(document) || !isRecord(document.mix_trackpad)) {
    throw new Error("This file does not contain MIX Trackpad settings.")
  }
  const extension = document.mix_trackpad
  if (extension.protocol !== 1 || extension.schema !== 1 || !isRecord(extension.settings)) {
    throw new Error("This file uses an unsupported Trackpad settings format.")
  }
  const values = { ...current }
  for (const field of mixFields) {
    if (!Object.hasOwn(extension.settings, field.name)) continue
    const value = extension.settings[field.name]
    if (typeof value !== "number") throw new Error(`${field.title} must be a number.`)
    values[field.name] = value
  }
  return validateMixValues(values)
}
