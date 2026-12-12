// SPDX-License-Identifier: GPL-2.0-or-later
import source from '@/data/keycodes.json'
import type { DeviceInfo } from './vial'

export type KeycodeOption = (typeof source.keys)[number]
export const keycodeCategories = ['Basic', 'Layers', 'Modifiers', 'Mouse', 'Media', 'Macros', 'MIX', 'Actions'] as const
export type KeycodeCategory = typeof keycodeCategories[number]
export const keycodeOptions = source.keys
const words = new Map(Object.entries(source.names).map(([name, value]) => [name.toUpperCase(), value]))
const unary = new Map(Object.entries(source.unary))
const codes = new Map(keycodeOptions.map((option) => [option.code, option]))
const masks = new Map(keycodeOptions.filter((option) => option.masked).map((option) => [option.code, option]))

words.set('EE_CLR', 0x7c03)

export function availableKeycodes(info: DeviceInfo) {
  return keycodeOptions.filter(({ id, feature, code, group }) => {
    if (feature && !info.keycodeFeatures.has(feature)) return false
    if (group === 'MIX') return code - 0x7e00 < info.customKeycodes.length
    if (group === 'Macros') {
      return id.startsWith('TD(') ? code - 0x5700 < info.tapDanceCount : /^M\d+$/.test(id) && code - 0x7700 < info.macroCount
    }
    return true
  })
}

export function formatKeycode(code: number): string {
  const operation = masks.get(code & 0xff00)
  const operand = codes.get(code & 0xff)
  if (operation && operand) return operation.id.replace('(kc)', '(' + operand.id + ')')
  return codes.get(code)?.id ?? '0x' + code.toString(16)
}

export function labelKeycode(code: number): string {
  const symbol = formatKeycode(code)
  if (code === 0) return 'None'
  if (code === 1) return 'Trans'
  const operation = masks.get(code & 0xff00)
  if (operation && (code & 0xff)) {
    const operand = codes.get(code & 0xff)
    return operand?.label ?? symbol
  }
  return codes.get(code)?.label ?? symbol
}

export type KeyBinding =
  | { kind: 'key'; key: number }
  | { kind: 'chord' | 'mod-tap'; key: number; modifiers: number }
  | { kind: 'layer-tap'; key: number; layer: number }

export const modifierNames = ['Ctrl', 'Shift', 'Alt', 'GUI'] as const

export function decodeBinding(code: number): KeyBinding {
  const key = code & 0xff
  if (code >= 0x0100 && code <= 0x1fff) return { kind: 'chord', key, modifiers: (code >> 8) & 31 }
  if (code >= 0x2000 && code <= 0x3fff) return { kind: 'mod-tap', key, modifiers: (code >> 8) & 31 }
  if (code >= 0x4000 && code <= 0x4fff) return { kind: 'layer-tap', key, layer: (code >> 8) & 15 }
  return { kind: 'key', key: code }
}

export function encodeBinding(binding: KeyBinding): number {
  switch (binding.kind) {
    case 'key': return binding.key
    case 'chord': return (binding.modifiers << 8) | binding.key
    case 'mod-tap': return 0x2000 | (binding.modifiers << 8) | binding.key
    case 'layer-tap': return 0x4000 | (binding.layer << 8) | binding.key
  }
}

export function displayBinding(code: number, label = labelKeycode) {
  const binding = decodeBinding(code)
  const main = label(binding.key)
  if (binding.kind === 'key') return { main, description: main }
  if (binding.kind === 'layer-tap') {
    return { main, detail: 'L' + binding.layer, description: `Tap ${main}, hold Layer ${binding.layer}` }
  }
  const side = binding.modifiers & 16 ? 'R' : 'L'
  const names = modifierNames.filter((_, bit) => binding.modifiers & (1 << bit))
  const short = names.length > 1 ? side + ' ' + names.join('+') : side + names.join('')
  const detail = names.length ? (binding.kind === 'chord' ? '+' : '') + short : undefined
  const full = names.length ? `${side === 'R' ? 'Right' : 'Left'} ${names.join(' + ')}` : 'no modifiers'
  return { main, detail, description: binding.kind === 'chord' ? `${full} + ${main}` : `Tap ${main}, hold ${full}` }
}

export function parseKeycode(text: string): number {
  const value = text.trim().toUpperCase().replace(/\s+/g, '')
  if (value.length > 128) throw new Error('Keycode expression is too long.')
  const tokens = value.match(/0X[0-9A-F]+|[0-9]+|[A-Z_][A-Z_0-9]*|[(),|]/g) ?? []
  if (tokens.join('') !== value) throw new Error('Invalid QMK keycode.')
  let cursor = 0

  function atom(depth: number): number {
    if (depth > 8) throw new Error('Keycode expression is nested too deeply.')
    const word = tokens[cursor++]
    if (!word) throw new Error('Enter a QMK keycode.')
    if (tokens[cursor] === '(') {
      cursor++
      const args = [expression(depth + 1)]
      if (tokens[cursor] === ',') {
        cursor++
        args.push(expression(depth + 1))
      }
      if (tokens[cursor++] !== ')') throw new Error('Incomplete QMK function.')
      const encoded = words.get(word + '(' + args[0] + ')')
      if (args.length === 1 && encoded !== undefined) return encoded
      const base = unary.get(word)
      if (args.length === 1 && base !== undefined && args[0] <= 0xff) {
        if (['TO', 'MO', 'DF', 'PDF', 'TG', 'TT', 'OSL'].includes(word) && args[0] > 15) {
          throw new Error('Choose a layer from 0 to 15.')
        }
        return base | args[0]
      }
      if (args.length === 2) {
        const [left, right] = args
        if (word === 'LT' && left < 16 && right < 256) return 0x4000 | (left << 8) | right
        if (word === 'MT' && left < 32 && right < 256) return 0x2000 | (left << 8) | right
        if (word === 'LM' && left < 16 && right < 32) return 0x5000 | (left << 5) | right
      }
      throw new Error('Invalid argument for ' + word + '.')
    }
    const named = words.get(word)
    if (named !== undefined) return named
    if (/^(?:0X[0-9A-F]+|[0-9]+)$/.test(word)) {
      const code = Number(word)
      if (Number.isInteger(code) && code >= 0 && code <= 0xffff) return code
    }
    throw new Error('Unknown keycode ' + word + '.')
  }

  function expression(depth: number): number {
    let code = atom(depth)
    while (tokens[cursor] === '|') {
      cursor++
      code |= atom(depth)
    }
    return code
  }

  const code = expression(0)
  if (cursor !== tokens.length || !Number.isInteger(code) || code < 0 || code > 0xffff) {
    throw new Error('Invalid QMK keycode.')
  }
  return code
}
