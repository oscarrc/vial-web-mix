// SPDX-License-Identifier: GPL-2.0-or-later
import { useId } from 'react'
import { PaletteKey } from '@/components/basic-keyboard'
import { keycodeCategories, modifierNames, type KeycodeCategory, type KeycodeOption } from '@/lib/keycodes'

const sections: Partial<Record<KeycodeCategory, readonly (readonly [string, RegExp])[]>> = {
  Layers: [
    ['Momentary', /^MO\(/],
    ['Tap key, hold layer', /^LT\d/],
    ['Toggle', /^TG\(/],
    ['One-shot', /^OSL\(/],
    ['Switch to layer', /^TO\(/],
    ['Tap-toggle', /^TT\(/],
    ['Set default layer', /^DF\(/],
    ['Save default layer', /^PDF\(/],
    ['Layer shortcuts', /./],
  ],
  Modifiers: [
    ['One-shot modifiers', /^OSM\(/],
    ['Mod-tap', /_T\(kc\)$/],
    ['Modifier chords', /\(kc\)$/],
    ['Special keys', /^KC_/],
  ],
  Mouse: [
    ['Pointer movement', /^KC_MS_/],
    ['Mouse buttons', /^KC_BTN/],
    ['Wheel', /^KC_WH_/],
    ['Pointer acceleration', /^KC_ACL/],
  ],
  Media: [
    ['Playback and volume', /^KC_(?:M[PNRSF]|MUTE|VOL|__VOL|EJCT)/],
    ['Browser and apps', /^KC_(?:W|MAIL|CALC|MYCM)/],
    ['Power and brightness', /^KC_(?:PWR|SLEP|WAKE|BRI)/],
    ['Editing and system keys', /^KC_(?:EXEC|HELP|SLCT|STOP|AGIN|UNDO|CUT|COPY|PSTE|FIND|L(?:CAP|NUM|SCR))/],
    ['Extended function keys', /^KC_F\d/],
  ],
  Macros: [
    ['Macro slots', /^M\d/],
    ['Tap dance slots', /^TD\(/],
  ],
  MIX: [
    ['Pointer and touch', /^(?:Trackpad|Pointer|Touch Sensitivity|Precision)/],
    ['Click and scroll', /^(?:Tap Click|Scroll|Natural Scroll)/],
    ['Automatic Mouse Layer', /^(?:Auto Mouse|Mouse Layer)/],
  ],
  Actions: [
    ['Typing features', /^(?:KC_AS|CMB_|QK_(?:CAPS_WORD|REPEAT|ALT_REPEAT))/],
    ['Modifier and key swaps', /^MAGIC_(?!.*(?:NKRO|EE_HANDS))/],
    ['Keyboard mode', /^MAGIC_(?:.*NKRO|EE_HANDS)/],
    ['Firmware and reset', /^QK_(?:BOOT|REBOOT|CLEAR_EEPROM)/],
  ],
}

const specialModifiers: Record<string, string> = {
  KC_GESC: 'Grave Escape',
  KC_LSPO: 'Left Shift / (',
  KC_RSPC: 'Right Shift / )',
  KC_LCPO: 'Left Ctrl / (',
  KC_RCPC: 'Right Ctrl / )',
  KC_LAPO: 'Left Alt / (',
  KC_RAPC: 'Right Alt / )',
  KC_SFTENT: 'Right Shift / Enter',
}

function keycodeCaption(option: KeycodeOption) {
  if (option.group !== 'Modifiers') return option.label
  if (!option.masked && !option.id.startsWith('OSM(')) return specialModifiers[option.id] ?? option.label
  const modifiers = (option.masked ? option.code >> 8 : option.code) & 31
  const names = modifierNames.filter((_, bit) => modifiers & (1 << bit))
  return names.length ? `${modifiers & 16 ? 'Right' : 'Left'} ${names.join(' + ')}` : option.label
}

function layerNumber({ id }: KeycodeOption) {
  return id.match(/^(?:MO|TG|OSL|TO|TT|DF|PDF)\((\d+)\)$/)?.[1] ?? id.match(/^LT(\d+)\(kc\)$/)?.[1]
}

export function KeycodeGroups({ options, category, search, disabled, onPick }: {
  options: readonly KeycodeOption[]
  category: KeycodeCategory
  search: string
  disabled: boolean
  onPick: (option: KeycodeOption) => void
}) {
  const id = useId()
  const buckets = (search ? keycodeCategories : [category]).flatMap((category) => {
    const rules = sections[category] ?? []
    const groups = new Map<string, KeycodeOption[]>(rules.map(([name]) => [name, []]))
    const fallback = category === 'Basic' ? 'Basic keys' : `Other ${category.toLowerCase()} keys`
    groups.set(fallback, [])
    for (const option of options) {
      if (option.group !== category) continue
      const name = rules.find(([, pattern]) => pattern.test(option.id) || pattern.test(option.label))?.[0] ?? fallback
      if (search && !`${option.id} ${option.label} ${keycodeCaption(option)} ${option.description} ${name}`.toLowerCase().includes(search)) continue
      groups.get(name)?.push(option)
    }
    return [...groups].filter(([, keys]) => keys.length > 0)
  })

  if (buckets.length === 0) return <p className="palette-empty">
    {search ? 'No keycodes match this search.' : 'This firmware has no keycodes in this category.'}
  </p>

  return <div className="keycode-groups">
    {buckets.map(([name, keys], index) => {
      const heading = `${id}-${index}`
      const numeric = !search && category === 'Layers' && keys.every((option) => layerNumber(option) !== undefined)
      return <section key={name} className="keycode-group" aria-labelledby={heading}>
        <h3 id={heading}>{name}</h3>
        <div className={numeric ? 'palette-grid layer-keycodes' : 'palette-grid'}>
          {keys.map((option) => <PaletteKey key={option.id} option={option} disabled={disabled} onPick={onPick}
            caption={numeric ? layerNumber(option) : option.code > 1 ? keycodeCaption(option) : undefined} />)}
        </div>
      </section>
    })}
  </div>
}
