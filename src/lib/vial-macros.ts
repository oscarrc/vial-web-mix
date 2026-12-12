// SPDX-License-Identifier: GPL-2.0-or-later
import { formatKeycode, parseKeycode } from "@/lib/keycodes"

export type MacroAction =
  | { kind: "text"; text: string }
  | { kind: "delay"; ms: number }
  | { kind: "tap" | "down" | "up"; keys: string[] }

export type Macro = MacroAction[]

const actions = ["tap", "down", "up"] as const
const maxDelay = 65024

export function decodeMacros(bytes: Uint8Array, count: number, protocol: number): Macro[] {
  let index = 0
  return Array.from({ length: count }, () => {
    const macro: Macro = []
    const next = () => {
      const value = bytes[index++]
      if (!value) throw new Error("The keyboard contains a truncated macro.")
      return value
    }

    while (index < bytes.length && bytes[index] !== 0) {
      const byte = next()
      const op = protocol >= 2 ? (byte === 1 ? next() : 0) : (byte <= 3 ? byte : 0)
      const previous = macro.at(-1)

      if (op === 0) {
        const text = String.fromCharCode(byte)
        if (previous?.kind === "text") previous.text += text
        else macro.push({ kind: "text", text })
      } else if (op === 4 && protocol >= 2) {
        macro.push({ kind: "delay", ms: (next() - 1) + (next() - 1) * 255 })
      } else {
        const kind = actions[op > 4 ? op - 5 : op - 1]
        if (!kind || op > 7 || (op > 4 && protocol < 5)) {
          throw new Error("The keyboard contains an unsupported macro action.")
        }
        let code = next()
        if (op > 4) {
          code |= next() << 8
          if (code > 0xff00) code = (code & 255) << 8
        }
        const key = formatKeycode(code)
        if (previous?.kind === kind) previous.keys.push(key)
        else macro.push({ kind, keys: [key] })
      }
    }

    if (index >= bytes.length) throw new Error("The keyboard macro buffer is missing a terminator.")
    index++
    return macro
  })
}

export function encodeMacros(macros: readonly Macro[], protocol: number): Uint8Array {
  const bytes: number[] = []
  for (const macro of macros) {
    for (const action of macro) {
      if (action.kind === "text") {
        for (const char of action.text) {
          const byte = char.charCodeAt(0)
          if (byte > 127 || byte === 0 || (protocol < 2 && byte <= 3) || byte === 1) {
            throw new Error("Macro text must use ASCII characters without command bytes.")
          }
          bytes.push(byte)
        }
      } else if (action.kind === "delay") {
        if (protocol < 2 || !Number.isInteger(action.ms) || action.ms < 0 || action.ms > maxDelay) {
          throw new Error(`The delay must be a whole number from 0 to ${maxDelay} ms on supported firmware.`)
        }
        bytes.push(1, 4, (action.ms % 255) + 1, Math.floor(action.ms / 255) + 1)
      } else {
        const op = actions.indexOf(action.kind) + 1
        for (const key of action.keys) {
          const code = parseKeycode(key)
          if (!Number.isInteger(code) || code <= 0 || code > 0xff00 || (code > 255 && protocol < 5)) {
            throw new Error(`This firmware cannot encode ${key} in a macro.`)
          }
          if (protocol >= 2) bytes.push(1)
          if (code < 256) bytes.push(op, code)
          else {
            const escaped = (code & 255) === 0 ? 0xff00 | (code >>> 8) : code
            bytes.push(op + 4, escaped & 255, escaped >>> 8)
          }
        }
      }
    }
    bytes.push(0)
  }
  return Uint8Array.from(bytes)
}

export function exportMacro(macro: Macro): unknown[][] {
  return macro.map((action) => {
    switch (action.kind) {
      case "text": return ["text", action.text]
      case "delay": return ["delay", action.ms]
      default: return [action.kind, ...action.keys]
    }
  })
}

export function importMacro(macro: unknown): Macro {
  if (!Array.isArray(macro)) throw new Error("Expected an array of macro actions.")
  return macro.map((raw: unknown) => {
    if (!Array.isArray(raw)) throw new Error("Invalid macro action.")
    const parts: unknown[] = raw
    const [kind, ...args] = parts
    switch (kind) {
      case "text":
        if (args.length === 1 && typeof args[0] === "string") return { kind, text: args[0] }
        break
      case "delay":
        if (args.length === 1 && typeof args[0] === "number") return { kind, ms: args[0] }
        break
      case "tap":
      case "down":
      case "up":
        return { kind, keys: args.map((value) => {
          if (typeof value === "string") return value
          if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 65535) return formatKeycode(value)
          throw new Error("Invalid macro keycode.")
        }) }
    }
    throw new Error("Invalid macro action.")
  })
}
