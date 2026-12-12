import { after, test } from "node:test"
import assert from "node:assert/strict"
import { createServer } from "vite"

const server = await createServer({ server: { middlewareMode: true }, appType: "custom" })
after(() => server.close())
const { decodeMacros, encodeMacros, exportMacro, importMacro } = await server.ssrLoadModule("/src/lib/vial-macros.ts")
const { readAdvancedBackup, prepareAdvancedRestore, readMacros, writeMacros, readQmkSettings, writeQmkSettings } =
  await server.ssrLoadModule("/src/lib/vial-advanced.ts")

test("Vial macro packets round-trip ASCII, short keys, escaped extended keys, and delays", () => {
  const actions = [
    { kind: "text", text: "MIX" },
    { kind: "tap", keys: ["KC_A"] },
    { kind: "down", keys: ["0x0100"] },
    { kind: "delay", ms: 512 },
    { kind: "up", keys: ["0x0100"] },
  ]
  const encoded = encodeMacros([actions, []], 6)
  assert.deepEqual([...encoded], [77, 73, 88, 1, 1, 4, 1, 6, 1, 255, 1, 4, 3, 3, 1, 7, 1, 255, 0, 0])
  assert.deepEqual(encodeMacros(decodeMacros(encoded, 2, 6), 6), encoded)
  assert.deepEqual(importMacro(exportMacro(actions)), actions)
  assert.throws(() => encodeMacros([[{ kind: "tap", keys: ["KC_NO"] }]], 6), /cannot encode/)
  assert.throws(() => decodeMacros(Uint8Array.of(1, 5, 65, 0), 1, 6), /truncated/)
})

function simulatedDevice({ initiallyUnlocked = true } = {}) {
  const capacity = 40
  const buffer = new Uint8Array(capacity)
  const dynamic = Uint8Array.of(4, 0, 5, 0, 6, 0, 7, 0, 200, 0)
  const history = []
  const device = {
    info: { vialProtocol: 6 },
    async assertUnlocked() {
      if (!initiallyUnlocked) throw new Error("Unlock the keyboard.")
    },
    async request(request) {
      const reply = new Uint8Array(32)
      reply.set(request)
      const [op, high, low, count] = request
      const offset = high * 256 + low
      if (op === 0x0c) reply[1] = 2
      else if (op === 0x0d) reply[2] = capacity
      else if (op === 0x0e) reply.set(buffer.subarray(offset, offset + count), 4)
      else if (op === 0x0f) {
        const payload = [...request].slice(4)
        history.push([offset, [...payload]])
        buffer.set(payload, offset)
      } else if (op === 0xfe && high === 0x09) {
        reply.fill(255)
      } else if (op === 0xfe && high === 0x0d) {
        reply.fill(0)
        if (low === 0) reply[0] = 1
        if (low === 1) reply.set(dynamic, 1)
        if (low === 2) {
          history.push(["tap dance", [...request].slice(4)])
          dynamic.set([...request].slice(4))
        }
      } else throw new Error(`Unexpected packet: ${request}`)
      return reply
    },
  }
  return { device, history }
}

test("macro saves are gated by unlock and commit the firmware sentinel only after writing slots", async () => {
  const { device, history } = simulatedDevice()
  const memory = await readMacros(device)
  const edited = [[{ kind: "text", text: "MIX" }], []]
  const saved = await writeMacros(device, memory, edited)
  assert.deepEqual(saved.macros, edited)
  assert.deepEqual(history, [[39, [255]], [0, [77, 73, 88, 0, 0]], [39, [0]]])

  const locked = simulatedDevice({ initiallyUnlocked: false })
  await assert.rejects(() => writeMacros(locked.device, memory, edited), /Unlock/)
  assert.deepEqual(locked.history, [])
})

test("advanced backup imports validate all entries before the first write", async () => {
  const { device, history } = simulatedDevice()
  const backup = await readAdvancedBackup(device)
  assert.deepEqual(backup.tap_dance, [["KC_A", "KC_B", "KC_C", "KC_D", 200]])
  await assert.rejects(() => prepareAdvancedRestore(device, {
    ...backup,
    tap_dance: [["KC_A", "KC_B", "KC_C", "KC_D", 2 ** 16]],
  }), /whole number/)
  assert.deepEqual(history, [])

  const restore = await prepareAdvancedRestore(device, {
    tap_dance: [["KC_D", "KC_C", "KC_B", "KC_A", 180]],
  })
  assert.deepEqual(history, [])
  await restore()
  assert.deepEqual((await readAdvancedBackup(device)).tap_dance, [["KC_D", "KC_C", "KC_B", "KC_A", 180]])
})

test("QMK settings use the keyboard's supported IDs and preserve high option bits", async () => {
  let bytes = [0, 2, 0, 0]
  let writes = 0
  const device = {
    info: { vialProtocol: 6 },
    async assertUnlocked() {},
    async request(packet) {
      assert.equal(packet[0], 0xfe)
      const reply = new Uint8Array(32)
      if (packet[1] === 0x09) {
        reply.fill(255)
        reply.set([21, 0, 250, 0])
      } else if (packet[1] === 0x0a) {
        assert.deepEqual(packet.slice(2), [21, 0])
        reply.set(bytes, 1)
      } else if (packet[1] === 0x0b) {
        assert.deepEqual(packet.slice(2, 4), [21, 0])
        bytes = packet.slice(4)
        writes++
      } else throw new Error("Unexpected packet.")
      return reply
    },
  }

  assert.deepEqual(await readQmkSettings(device), { 21: 512 })
  await writeQmkSettings(device, { 21: 513 })
  assert.equal(writes, 1)
  assert.deepEqual(bytes, [1, 2, 0, 0])
  assert.deepEqual(await readQmkSettings(device), { 21: 513 })
})
