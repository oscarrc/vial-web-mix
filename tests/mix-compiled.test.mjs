// SPDX-License-Identifier: GPL-2.0-or-later
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  exportMixSettings,
  importMixSettings,
  mixFields,
  mixPreset,
  readMixSettings,
  readMixStatus,
  validateMixValues,
  writeMixSettings,
} from "../src/lib/mix.ts"

const workspace = process.env.MIX_WORKSPACE_ROOT ?? fileURLToPath(new URL("../../../", import.meta.url))
const firmware = join(workspace, "firmware", "vial-qmk", "keyboards", "cube_studio", "mix", "keymaps", "vial")
const fixture = join(workspace, "tests", "firmware_bridge.c")

test("Trackpad settings round-trip through the compiled firmware protocol", {
  skip: !existsSync(fixture) || !existsSync(join(firmware, "mix_protocol.c"))
    ? "Run from the MIX workspace or set MIX_WORKSPACE_ROOT to use the compiled C fixture."
    : false,
}, async () => {
  const artifacts = join(workspace, "artifacts")
  mkdirSync(artifacts, { recursive: true })
  const directory = mkdtempSync(join(artifacts, "mix-ts-protocol-"))
  try {
    const library = join(directory, "protocol.so")
    execFileSync(process.env.CC ?? "gcc", [
      "-shared", "-fPIC", "-I", firmware, fixture,
      join(firmware, "mix_engine.c"), join(firmware, "mix_protocol.c"), "-o", library,
    ])

    const child = spawn("python3", ["-u", "-c", `
import ctypes, sys
device = ctypes.CDLL(sys.argv[1])
device.device_init()
for line in sys.stdin:
    value = line.strip()
    if value.startswith("lock "):
        device.device_unlock(int(value.split()[1]))
        print("ok")
    elif value == "save":
        device.device_save()
        device.device_reboot()
        print("ok")
    else:
        packet = (ctypes.c_uint8 * 32).from_buffer_copy(bytes.fromhex(value))
        device.device_packet(packet)
        print(bytes(packet).hex())
`, library], { stdio: ["pipe", "pipe", "inherit"] })

    const exited = once(child, "exit")
    const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    async function exchange(value) {
      child.stdin.write(value + "\n")
      const reply = await replies.next()
      assert.equal(reply.done, false)
      return reply.value
    }
    const device = {
      info: { trackpad: true },
      async assertUnlocked() {},
      async request(packet) {
        return Uint8Array.from(Buffer.from(await exchange(Buffer.from(packet).toString("hex")), "hex"))
      },
    }

    try {
      assert.equal(mixFields.length, 43)
      const defaultValues = mixPreset("default")
      const initial = await readMixSettings(device)
      assert.deepEqual(initial.values, defaultValues)
      assert.equal((await readMixStatus(device)).synchronized, true)
      assert.equal((await readMixStatus(device)).pending, false)

      await exchange("lock 0")
      await assert.rejects(writeMixSettings(device, initial, { ...defaultValues, speed: 175 }), /Unlock the keyboard/)
      assert.equal((await readMixSettings(device)).values.speed, 100)
      await exchange("lock 1")

      let snapshot = await writeMixSettings(device, initial, { ...defaultValues, speed: 175 })
      assert.equal(snapshot.values.speed, 175)
      assert.equal((await readMixStatus(device)).pending, true)
      await exchange("save")
      assert.equal((await readMixSettings(device)).values.speed, 175)
      assert.equal((await readMixStatus(device)).pending, false)
      await assert.rejects(writeMixSettings(device, initial, { ...defaultValues, speed: 150 }), /changed since/)

      for (const field of mixFields) {
        for (const number of [field.min, field.max]) {
          const expected = { ...defaultValues, [field.name]: number }
          snapshot = await writeMixSettings(device, snapshot, expected)
          assert.deepEqual(snapshot.values, expected)
        }
      }

      assert.throws(() => validateMixValues({ ...defaultValues, middle: 1, middle_zone: defaultValues.right_zone }), /overlap/)
      assert.deepEqual(importMixSettings(exportMixSettings(snapshot.values), defaultValues), snapshot.values)
      assert.throws(() => importMixSettings('{"mix_trackpad":{"protocol":1,"schema":2,"settings":{}}}', defaultValues), /unsupported/)
      const partial = '{"mix_trackpad":{"protocol":1,"schema":1,"settings":{"speed":160,"future":999}}}'
      assert.equal(importMixSettings(partial, defaultValues).speed, 160)
      await assert.rejects(readMixSettings({ ...device, info: { trackpad: false } }), /does not advertise/)
    } finally {
      child.stdin.end()
      await exited
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
