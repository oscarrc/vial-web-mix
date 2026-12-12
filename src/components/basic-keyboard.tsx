// SPDX-License-Identifier: GPL-2.0-or-later
import type { KeycodeOption } from '@/lib/keycodes'

type Key = string | readonly [code: string, units: number]
const main: readonly (readonly Key[])[] = [
  ['ESCAPE', ['', 1], 'F1', 'F2', 'F3', 'F4', ['', 0.5], 'F5', 'F6', 'F7', 'F8', ['', 0.5], 'F9', 'F10', 'F11', 'F12'],
  ['GRAVE', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'MINUS', 'EQUAL', ['BSPACE', 2]],
  [['TAB', 1.5], 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', 'LBRACKET', 'RBRACKET', ['BSLASH', 1.5]],
  [['CAPSLOCK', 1.75], 'A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'SCOLON', 'QUOTE', ['ENTER', 2.25]],
  [['LSHIFT', 2.25], 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'COMMA', 'DOT', 'SLASH', ['RSHIFT', 2.75]],
  [['LCTRL', 1.25], ['LGUI', 1.25], ['LALT', 1.25], ['SPACE', 6.25], ['RALT', 1.25], ['RGUI', 1.25], ['APPLICATION', 1.25], ['RCTRL', 1.25]],
]
const navigation = [
  ['PSCREEN', 'SCROLLLOCK', 'PAUSE'], ['INSERT', 'HOME', 'PGUP'], ['DELETE', 'END', 'PGDOWN'],
  ['', '', ''], ['', 'UP', ''], ['LEFT', 'DOWN', 'RIGHT'],
] as const
const numpad = [
  ['NUMLOCK', 2, 1], ['KP_SLASH', 2, 2], ['KP_ASTERISK', 2, 3], ['KP_MINUS', 2, 4],
  ['KP_7', 3, 1], ['KP_8', 3, 2], ['KP_9', 3, 3], ['KP_PLUS', 3, 4, 2],
  ['KP_4', 4, 1], ['KP_5', 4, 2], ['KP_6', 4, 3],
  ['KP_1', 5, 1], ['KP_2', 5, 2], ['KP_3', 5, 3], ['KP_ENTER', 5, 4, 2],
  ['KP_0', 6, 1, 1, 2], ['KP_DOT', 6, 3],
] as const
const shortLabels: Record<string, string> = {
  PSCREEN: 'Prt Sc', SCROLLLOCK: 'Scr Lk', NUMLOCK: 'Num Lk', KP_ENTER: 'Enter',
  INSERT: 'Ins', PGUP: 'Pg Up', PGDOWN: 'Pg Dn', LEFT: '←', UP: '↑', RIGHT: '→', DOWN: '↓',
}

export function PaletteKey({ option, disabled, onPick, caption }: {
  option: KeycodeOption
  disabled: boolean
  onPick: (option: KeycodeOption) => void
  caption?: string
}) {
  const label = option.code === 0 ? 'No key' : option.code === 1 ? 'Transparent' : option.label
  const text = caption ?? label
  return <button type="button" title={option.description ? `${option.id} · ${option.description}` : option.id}
    aria-label={text === option.id ? text : `${text} ${option.id}`}
    disabled={disabled} onClick={() => onPick(option)}>{text}</button>
}

export function BasicKeyboard({ options, disabled, onPick }: {
  options: readonly KeycodeOption[]
  disabled: boolean
  onPick: (option: KeycodeOption) => void
}) {
  const entries = new Map(options.map((option) => [option.id.slice(3), option]))
  const used = new Set<string>()
  function key(code: string) {
    const option = entries.get(code)
    if (!option) return null
    used.add(option.id)
    return <PaletteKey option={option} caption={shortLabels[code]} disabled={disabled} onPick={onPick} />
  }
  const standard = <div className="basic-keyboard-scroll" role="region" aria-label="Full-size QWERTY keyboard" tabIndex={0}>
    <div className="basic-keyboard">
      <div className="basic-main" aria-label="Typing and function keys">
        {main.map((row, index) => <div className="basic-row" key={index}>
          {row.map((entry, col) => {
            const [code, units] = typeof entry === 'string' ? [entry, 1] : entry
            return <div key={col} style={{ gridColumn: `span ${units * 4}` }}>{key(code)}</div>
          })}
        </div>)}
      </div>
      <div className="basic-navigation" aria-label="Navigation keys">
        {navigation.flatMap((row, index) => row.map((code, col) => <div key={`${index}-${col}`}>{key(code)}</div>))}
      </div>
      <div className="basic-numpad" aria-label="Numeric keypad">
        {numpad.map(([code, row, col, height = 1, width = 1]) => <div key={code}
          style={{ gridRow: `${row} / span ${height}`, gridColumn: `${col} / span ${width}` }}>{key(code)}</div>)}
      </div>
    </div>
  </div>
  return <>
    {standard}
    <h3 className="mb-2 mt-4 text-xs font-semibold text-muted-foreground">Extra keys</h3>
    <div className="palette-grid basic-extras">
      {options.filter((option) => !used.has(option.id)).map((option) => <PaletteKey key={option.id} option={option} disabled={disabled} onPick={onPick} />)}
    </div>
  </>
}
