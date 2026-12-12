// SPDX-License-Identifier: GPL-2.0-or-later
import { formatKeycode, parseKeycode } from './keycodes'
import { prepareAdvancedRestore, readAdvancedBackup } from './vial-advanced'
import type { VialDevice } from './vial'

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readCode(value: unknown): number | undefined {
  if (value === -1) return
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffff) return value
  if (typeof value === 'string') return parseKeycode(value)
  throw new Error('The layout contains an invalid keycode.')
}

export async function downloadVialLayout(device: VialDevice) {
  const keys = await device.readAllKeymaps()
  const advanced = await readAdvancedBackup(device)
  const encoders = []
  for (let layer = 0; layer < device.info.layers; layer++) {
    encoders.push((await device.readEncoders(layer)).map((pair) => pair.map(formatKeycode)))
  }
  const { rows, columns, uid, vialProtocol, viaProtocol } = device.info
  const body = JSON.stringify({
    version: 1,
    layout: keys.map((flat) => Array.from({ length: rows }, (_, row) =>
      flat.slice(row * columns, (row + 1) * columns).map(formatKeycode))),
    encoder_layout: encoders,
    layout_options: -1,
    via_protocol: viaProtocol,
    vial_protocol: vialProtocol,
    ...advanced,
  }, null, 2)
  // Vial expects the UID as an exact JSON integer. JavaScript Number loses bits here.
  const text = '{\n  "uid": ' + uid.toString() + ',' + body.slice(1) + '\n'
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'mix-layout.vil'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 750)
}

export async function prepareVialLayout(device: VialDevice, text: string) {
  if (text.length > 1_048_576) throw new Error('Choose a Vial layout under 1 MiB.')
  const backup: unknown = JSON.parse(text.replace(/"uid"(\s*:\s*)(-?\d+)(?=\s*[,}])/,
    (_, separator: string, value: string) => '"uid"' + separator + '"' + value + '"'))
  if (!isObject(backup) || backup.version !== 1 || !Array.isArray(backup.layout) || !Array.isArray(backup.encoder_layout)) {
    throw new Error('Choose a valid version 1 Vial layout file.')
  }
  const { rows, columns, layers, encoders, uid } = device.info
  if (backup.uid !== undefined && String(backup.uid) !== uid.toString()) {
    throw new Error('The layout was saved for a different keyboard.')
  }
  if (backup.layout.length > layers || backup.encoder_layout.length > layers) throw new Error('The file has more layers than this keyboard.')
  const keyWrites: { layer: number; row: number; column: number; code: number }[] = []
  const encoderWrites: { layer: number; index: number; direction: 0 | 1; code: number }[] = []
  for (const [layer, matrix] of backup.layout.entries()) {
    if (!Array.isArray(matrix) || matrix.length !== rows) throw new Error('The layout matrix does not match the MIX.')
    for (const [row, cells] of matrix.entries()) {
      if (!Array.isArray(cells) || cells.length !== columns) throw new Error('The layout matrix does not match the MIX.')
      for (const [column, value] of cells.entries()) {
        const code = readCode(value)
        if (code !== undefined) keyWrites.push({ layer, row, column, code })
      }
    }
  }
  for (const [layer, positions] of backup.encoder_layout.entries()) {
    if (!Array.isArray(positions) || positions.length !== encoders) throw new Error('The encoder layout does not match the MIX.')
    for (const [index, pair] of positions.entries()) {
      if (!Array.isArray(pair) || pair.length !== 2) throw new Error('Invalid encoder mapping.')
      for (const direction of [0, 1] as const) {
        const code = readCode(pair[direction])
        if (code !== undefined) encoderWrites.push({ layer, index, direction, code })
      }
    }
  }
  const restoreAdvanced = await prepareAdvancedRestore(device, backup)
  const currentKeys = await device.readAllKeymaps()
  const currentEncoders: [number, number][][] = []
  for (let layer = 0; layer < backup.encoder_layout.length; layer++) {
    currentEncoders.push(await device.readEncoders(layer))
  }

  return async () => {
    await device.assertUnlocked()
    for (const key of keyWrites) {
      if (currentKeys[key.layer]?.[key.row * columns + key.column] !== key.code) {
        await device.writeKey(key.layer, key.row, key.column, key.code)
      }
    }
    for (const encoder of encoderWrites) {
      if (currentEncoders[encoder.layer]?.[encoder.index]?.[encoder.direction] !== encoder.code) {
        await device.writeEncoder(encoder.layer, encoder.index, encoder.direction, encoder.code)
      }
    }
    await restoreAdvanced()
  }
}
