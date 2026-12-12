// SPDX-License-Identifier: GPL-2.0-or-later
import { MIX_PRODUCT_ID, MIX_VENDOR_ID, openMixTransport, REPORT_SIZE } from "./webhid"
import type { ReportTransport } from "./webhid"

export interface DeviceInfo {
  name: string
  uid: bigint
  viaProtocol: number
  vialProtocol: number
  rows: number
  columns: number
  layers: number
  encoders: number
  trackpad: boolean
  keycodeFeatures: ReadonlySet<string>
  macroCount: number
  tapDanceCount: number
  customKeycodes: readonly { name: string; title: string; shortName: string }[]
}

export type Position = { row: number; column: number }
export type UnlockStatus = { unlocked: boolean; inProgress: boolean; keys: Position[] }

const MIX_UID = 0xa77ef8b9c7ce4b6dn
const VIAL = 0xfe
const KEYMAP_CHUNK = 28
const MATRIX_ROWS = 10
const MATRIX_COLUMNS = 6
const MAX_COMPRESSED_DEFINITION = 64 * 1024
const MAX_DEFINITION = 256 * 1024
const UNLOCK_POLL_MS = 200
const UNLOCK_LIMIT_MS = 60_000
const WRITE_COMMANDS = new Set([0x03, 0x06, 0x07, 0x09, 0x0a, 0x0f, 0x10, 0x13])
const VIAL_WRITES = new Set([0x0b, 0x0c])
const DYNAMIC_WRITES = new Set([0x02, 0x04, 0x06, 0x08])
const UNLOCK_COMMANDS = new Set([0x05, 0x06, 0x07])

function view(report: Uint8Array) {
  return new DataView(report.buffer, report.byteOffset, report.byteLength)
}

async function exchange(transport: ReportTransport, payload: readonly number[] | Uint8Array) {
  const report = await transport.exchange(Uint8Array.from(payload))
  if (report.length !== REPORT_SIZE) throw new Error("MIX returned an incomplete Vial response.")
  return report
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isCustomKeycode(value: unknown): value is DeviceInfo["customKeycodes"][number] {
  return isRecord(value) && typeof value.name === "string" && typeof value.title === "string" &&
    typeof value.shortName === "string"
}

function parseDefinition(data: unknown): Pick<DeviceInfo, "name" | "rows" | "columns" | "encoders" | "trackpad" | "customKeycodes"> {
  if (
    !isRecord(data) || typeof data.name !== "string" ||
    Number(data.vendorId) !== MIX_VENDOR_ID || Number(data.productId) !== MIX_PRODUCT_ID ||
    !isRecord(data.matrix) || data.matrix.rows !== MATRIX_ROWS || data.matrix.cols !== MATRIX_COLUMNS ||
    !isRecord(data.layouts) || !Array.isArray(data.layouts.keymap)
  ) {
    throw new Error("The keyboard definition does not match the MIX matrix.")
  }
  const customKeycodes: unknown = data.customKeycodes ?? []
  if (!Array.isArray(customKeycodes) || customKeycodes.length > 32 || !customKeycodes.every(isCustomKeycode)) {
    throw new Error("The MIX definition has invalid custom keycodes.")
  }
  return {
    name: data.name,
    rows: data.matrix.rows,
    columns: data.matrix.cols,
    encoders: data.encoder === true ? 2 : 0,
    trackpad: isRecord(data.vial) && data.vial.mix_trackpad === 1,
    customKeycodes,
  }
}

async function decodeDefinition(input: Uint8Array<ArrayBuffer>): Promise<unknown> {
  const { default: xz } = await import("xz-decompress")
  const reader = new xz.XzReadableStream(new Blob([input]).stream()).getReader()
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let decoded = ""
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_DEFINITION) throw new Error("The MIX keyboard definition is too large.")
      decoded += decoder.decode(value, { stream: true })
    }
    return JSON.parse(decoded + decoder.decode())
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function parseUnlock(report: Uint8Array): UnlockStatus {
  const [unlocked, inProgress] = report
  if ((unlocked !== 0 && unlocked !== 1) || (inProgress !== 0 && inProgress !== 1)) {
    throw new Error("MIX returned an invalid unlock status.")
  }

  const keys: Position[] = []
  for (let offset = 2; offset < REPORT_SIZE; offset += 2) {
    const row = report[offset]
    const column = report[offset + 1]
    if (row === 0xff && column === 0xff) continue
    if (row >= MATRIX_ROWS || column >= MATRIX_COLUMNS) {
      throw new Error("MIX returned an invalid unlock key position.")
    }
    keys.push({ row, column })
  }
  return { unlocked: unlocked === 1, inProgress: inProgress === 1, keys }
}

function assertIndex(value: number, size: number, label: string) {
  if (!Number.isInteger(value) || value < 0 || value >= size) {
    throw new RangeError(`Invalid ${label} for this MIX.`)
  }
}

function bigEndian(value: number): [number, number] {
  return [value >>> 8, value & 0xff]
}

function assertEcho(report: Uint8Array, header: readonly number[]) {
  if (header.some((byte, index) => byte !== report[index])) {
    throw new Error("MIX returned an unexpected Vial response.")
  }
}

export function assignmentRequiresUnlock(code: number): boolean {
  return code === 0x7c00 || code === 0x7c01 || code === 0x7c03
}

function requiresUnlock(payload: Uint8Array): boolean {
  const [prefix, operation, subOperation, , mixOperation] = payload
  if (prefix === VIAL) {
    if (operation === 0x04) return assignmentRequiresUnlock((payload[5] << 8) | payload[6])
    return VIAL_WRITES.has(operation) || (operation === 0x0d && DYNAMIC_WRITES.has(subOperation))
  }
  if (prefix === 0x05) return assignmentRequiresUnlock((payload[4] << 8) | payload[5])
  if (prefix === 0x7d) return mixOperation >= 2 && mixOperation <= 5
  return WRITE_COMMANDS.has(prefix) || (prefix === 0x02 && operation === 0x03)
}

export class VialDevice {
  readonly info: DeviceInfo
  readonly #transport: ReportTransport
  #tail: Promise<unknown> = Promise.resolve()
  #unlockPhase: "idle" | "polling" | "interrupted" = "idle"

  private constructor(transport: ReportTransport, info: DeviceInfo) {
    this.#transport = transport
    this.info = info
  }

  static async open(transport: ReportTransport): Promise<VialDevice> {
    const identity = view(await exchange(transport, [VIAL, 0x00]))
    const vialProtocol = identity.getUint32(0, true)
    const uid = identity.getBigUint64(4, true)
    if (uid !== MIX_UID || vialProtocol !== 6) {
      throw new Error("This configurator requires a CUBE_STUDIO MIX on Vial protocol 6.")
    }

    const unlock = parseUnlock(await exchange(transport, [VIAL, 0x05]))
    if (unlock.inProgress) {
      throw new Error("An unlock is already in progress. Unplug and reconnect the MIX before opening a new session.")
    }

    const via = await exchange(transport, [0x01])
    assertEcho(via, [0x01])
    const viaProtocol = view(via).getUint16(1)
    if (viaProtocol !== 9) throw new Error("This MIX uses an unsupported VIA protocol version.")

    const layerReply = await exchange(transport, [0x11])
    assertEcho(layerReply, [0x11])
    const layers = layerReply[1]
    if (layers !== 16) throw new Error("This MIX definition does not have the expected 16 layers.")

    const definitionLength = view(await exchange(transport, [VIAL, 0x01])).getUint32(0, true)
    if (!definitionLength || definitionLength > MAX_COMPRESSED_DEFINITION) {
      throw new Error("MIX reported an invalid keyboard definition size.")
    }

    const compressed = new Uint8Array(definitionLength)
    for (let offset = 0; offset < definitionLength; offset += REPORT_SIZE) {
      const page = offset / REPORT_SIZE
      const packet = await exchange(transport, [VIAL, 0x02, page & 0xff, page >>> 8])
      compressed.set(packet.subarray(0, Math.min(REPORT_SIZE, definitionLength - offset)), offset)
    }
    const definition = parseDefinition(await decodeDefinition(compressed))
    const dynamic = await exchange(transport, [VIAL, 0x0d, 0])
    const macros = await exchange(transport, [0x0c])
    assertEcho(macros, [0x0c])
    const keycodeFeatures = new Set(["persistent_default_layer"])
    if (dynamic[31] & 1) keycodeFeatures.add("caps_word")
    if (dynamic[31] & 2) keycodeFeatures.add("layer_lock")
    if (dynamic[3]) keycodeFeatures.add("repeat_key")
    return new VialDevice(transport, { ...definition, uid, viaProtocol, vialProtocol, layers, keycodeFeatures,
      macroCount: macros[1], tapDanceCount: dynamic[0] })
  }

  request(payload: readonly number[] | Uint8Array): Promise<Uint8Array> {
    if (!payload.length || payload.length > REPORT_SIZE || !payload.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 0xff)) {
      return Promise.reject(new RangeError("Invalid Vial command."))
    }
    if (payload[0] === 0x0b) return Promise.reject(new Error("Bootloader commands are disabled."))
    if (payload[0] === 0x7d && !this.info.trackpad) {
      return Promise.reject(new Error("This MIX firmware does not advertise trackpad settings."))
    }

    const packet = Uint8Array.from(payload)
    const send = async () => {
      if (this.#unlockPhase !== "idle" && !(packet[0] === VIAL && UNLOCK_COMMANDS.has(packet[1]))) {
        throw new Error("Finish the physical unlock before configuring your MIX.")
      }
      if (requiresUnlock(packet)) {
        const status = parseUnlock(await exchange(this.#transport, [VIAL, 0x05]))
        if (!status.unlocked || status.inProgress) throw new Error("Unlock the MIX before changing its settings.")
      }
      return exchange(this.#transport, packet)
    }

    const result = this.#tail.then(send)
    this.#tail = result.catch(() => undefined)
    return result
  }

  close(): Promise<void> {
    return this.#transport.close()
  }

  async getUnlockStatus(): Promise<UnlockStatus> {
    const status = parseUnlock(await this.request([VIAL, 0x05]))
    if (this.#unlockPhase !== "polling") {
      this.#unlockPhase = status.inProgress ? "interrupted" : "idle"
    }
    return status
  }

  async assertUnlocked(): Promise<void> {
    const status = await this.getUnlockStatus()
    if (!status.unlocked || status.inProgress) throw new Error("Unlock the MIX before changing its settings.")
  }

  async unlock(onProgress: (remaining: number) => void, signal: AbortSignal): Promise<void> {
    if (this.#unlockPhase === "polling") throw new Error("Unlock is already in progress.")
    let waitingForKeys = this.#unlockPhase === "interrupted"
    this.#unlockPhase = "polling"
    const deadline = Date.now() + UNLOCK_LIMIT_MS
    try {
      signal.throwIfAborted()
      const status = await this.getUnlockStatus()
      waitingForKeys = status.inProgress
      if (status.unlocked && !status.inProgress) return
      if (!status.keys.length) throw new Error("MIX did not report a physical unlock combination.")
      signal.throwIfAborted()
      if (!status.inProgress) {
        waitingForKeys = true
        await this.request([VIAL, 0x06])
      }

      while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, UNLOCK_POLL_MS))
        signal.throwIfAborted()
        const [unlocked, inProgress, remaining] = await this.request([VIAL, 0x07])
        if (unlocked === 1 && inProgress === 0) {
          waitingForKeys = false
          onProgress(0)
          return
        }
        if (unlocked !== 0 || inProgress !== 1 || remaining > 50) {
          throw new Error("MIX returned invalid unlock progress.")
        }
        onProgress(remaining)
      }
      throw new Error("Unlock timed out. Resume with the physical keys or unplug and reconnect the MIX.")
    } finally {
      this.#unlockPhase = waitingForKeys ? "interrupted" : "idle"
    }
  }

  async lock(): Promise<void> {
    if ((await this.getUnlockStatus()).inProgress) {
      throw new Error("Finish the physical unlock or unplug and reconnect the MIX before locking it.")
    }
    await this.request([VIAL, 0x08])
    if ((await this.getUnlockStatus()).unlocked) throw new Error("MIX did not lock.")
  }

  async #readKeycodes(start: number, count: number): Promise<number[]> {
    const bytes = count * 2
    const result: number[] = []
    for (let offset = 0; offset < bytes; offset += KEYMAP_CHUNK) {
      const size = Math.min(KEYMAP_CHUNK, bytes - offset)
      const header = [0x12, ...bigEndian(start + offset), size]
      const report = await this.request(header)
      assertEcho(report, header)
      const keys = view(report)
      for (let index = 0; index < size; index += 2) result.push(keys.getUint16(4 + index))
    }
    return result
  }

  async readKeymap(layer: number): Promise<number[]> {
    assertIndex(layer, this.info.layers, "layer")
    const cells = this.info.rows * this.info.columns
    return this.#readKeycodes(layer * cells * 2, cells)
  }

  async readAllKeymaps(): Promise<number[][]> {
    const cells = this.info.rows * this.info.columns
    const values = await this.#readKeycodes(0, cells * this.info.layers)
    return Array.from({ length: this.info.layers }, (_, index) => values.slice(index * cells, (index + 1) * cells))
  }

  async readEncoders(layer: number): Promise<[number, number][]> {
    assertIndex(layer, this.info.layers, "layer")
    const values: [number, number][] = []
    for (let index = 0; index < this.info.encoders; index++) {
      const response = view(await this.request([VIAL, 0x03, layer, index]))
      values.push([response.getUint16(0), response.getUint16(2)])
    }
    return values
  }

  async writeKey(layer: number, row: number, column: number, keycode: number): Promise<void> {
    assertIndex(layer, this.info.layers, "layer")
    assertIndex(row, this.info.rows, "row")
    assertIndex(column, this.info.columns, "column")
    assertIndex(keycode, 0x10000, "keycode")
    const packet = [0x05, layer, row, column, ...bigEndian(keycode)]
    assertEcho(await this.request(packet), packet)
    const header = [0x04, layer, row, column]
    const reply = await this.request(header)
    assertEcho(reply, header)
    if (view(reply).getUint16(4) !== keycode) throw new Error("MIX did not save the key assignment.")
  }

  async writeEncoder(layer: number, index: number, direction: 0 | 1, keycode: number): Promise<void> {
    assertIndex(layer, this.info.layers, "layer")
    assertIndex(index, this.info.encoders, "encoder")
    assertIndex(direction, 2, "encoder direction")
    assertIndex(keycode, 0x10000, "keycode")
    const packet = [VIAL, 0x04, layer, index, direction, ...bigEndian(keycode)]
    assertEcho(await this.request(packet), packet)
    const reply = view(await this.request([VIAL, 0x03, layer, index]))
    if (reply.getUint16(direction * 2) !== keycode) throw new Error("MIX did not save the encoder assignment.")
  }

  async readMatrix(): Promise<Position[]> {
    const header = [0x02, 0x03]
    const report = await this.request(header)
    assertEcho(report, header)
    const keys: Position[] = []
    const bytesPerRow = Math.ceil(this.info.columns / 8)
    for (let row = 0; row < this.info.rows; row++) {
      for (let column = 0; column < this.info.columns; column++) {
        const offset = 2 + row * bytesPerRow + bytesPerRow - 1 - (column >>> 3)
        if ((report[offset] & (1 << (column & 7))) !== 0) keys.push({ row, column })
      }
    }
    return keys
  }
}

export async function connectMix(onDisconnect: () => void): Promise<VialDevice | null> {
  const transport = await openMixTransport(onDisconnect)
  if (!transport) return null
  try {
    return await VialDevice.open(transport)
  } catch (error) {
    await transport.close()
    throw error
  }
}
