import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Fingerprint, Grip, MousePointer2 } from 'lucide-react'
import type { CSSProperties, Ref } from 'react'
import geometry from '@/data/mix-layout.json'
import { displayBinding, formatKeycode, labelKeycode } from '@/lib/keycodes'

export type KeySelection =
  | { kind: 'key'; row: number; column: number }
  | { kind: 'encoder'; index: number; direction: 0 | 1 }

export type BoardTrackpad = { mode: 'preview' } | {
  mode: 'test'
  active: boolean
  areaRef: Ref<HTMLDivElement>
  pointer: { x: number; y: number } | null
  touch?: boolean
  scrolling?: boolean
  dragging?: boolean
  output: string
}

type BoardProps = {
  keys: readonly number[]
  encoders: readonly number[][]
  selected?: KeySelection
  pressed?: ReadonlySet<string>
  encoderEvents?: ReadonlyMap<number, number> | null
  wheelMotion?: number | null
  trackpad?: BoardTrackpad
  caption?: string
  onSelect?: (selection: KeySelection) => void
  label?: (code: number) => string
}

type KeyStyle = CSSProperties & Record<`--${'desk' | 'stack'}-${'x' | 'y' | 'width' | 'height'}`, string>

const capLabels: Record<string, string> = { 'Caps Lock': 'Caps', LShift: 'L⇧', RShift: 'R⇧', Transparent: 'Trans' }
const wheelDirections = new Map([
  [217, { Icon: ArrowUp, label: 'Scroll up' }], [218, { Icon: ArrowDown, label: 'Scroll down' }],
  [219, { Icon: ArrowLeft, label: 'Scroll left' }], [220, { Icon: ArrowRight, label: 'Scroll right' }],
])

function position(x: number, y: number, width: number, height: number, right: boolean, hardware: boolean, angle = 0): KeyStyle {
  const boardHeight = hardware ? 6.62 : 5.7
  const stackHeight = hardware ? 13.95 : 12.2
  const stackOffset = hardware ? 6.85 : 5.85
  return {
    '--desk-x': (x + 0.19) / 16.3 * 100 + '%',
    '--desk-y': (y + 0.15) / boardHeight * 100 + '%',
    '--desk-width': width / 16.3 * 100 + '%',
    '--desk-height': height / boardHeight * 100 + '%',
    '--stack-x': (x + 0.24 - (right ? 8.05 : 0)) / 8.3 * 100 + '%',
    '--stack-y': (y + 0.18 + (right ? stackOffset : 0)) / stackHeight * 100 + '%',
    '--stack-width': width / 8.3 * 100 + '%',
    '--stack-height': height / stackHeight * 100 + '%',
    transform: `translate(-50%, -50%) rotate(${angle}deg)`,
  }
}

function BoardPad({ pad, wheelMotion }: { pad: BoardTrackpad; wheelMotion?: number | null }) {
  const style = position(8.82, 2.02, 1.94, 1.94, true, true)
  const test = pad.mode === 'test' ? pad : null
  const wheel = test?.output === 'Scroll' && wheelMotion ? wheelDirections.get(wheelMotion) : undefined
  const activity = wheel?.label || (test?.dragging ? 'Drag' : test?.scrolling ? 'Scroll' : test?.output || (test?.touch ? 'Touch' : ''))
  const active = test?.active && (Boolean(activity) || Boolean(test.pointer))
  const Icon = wheel?.Icon ?? (activity ? Fingerprint : MousePointer2)
  return <div className="board-part board-trackpad" data-active={active || undefined} style={style}
    ref={test?.areaRef} role="region" aria-label={test ? 'Trackpad test area' : 'Trackpad'}>
    <div className="trackpad-legend" data-wheel={wheel ? wheelMotion : undefined}>
      <Icon aria-hidden="true" />
      <span>{activity || (test?.active ? 'Test here' : 'Trackpad')}</span>
    </div>
    {test?.active && test.pointer && <span className="trackpad-marker" aria-hidden="true"
      style={{ left: test.pointer.x + '%', top: test.pointer.y + '%' }} />}
  </div>
}

export function MatrixBoard({ keys, encoders, selected, pressed, encoderEvents, wheelMotion, trackpad, caption, onSelect, label = labelKeycode }: BoardProps) {
  const hardware = encoders.length > 0 || !!trackpad
  return (
    <>
      <div className="board-viewport">
        <div className={'keyplane' + (hardware ? ' keyplane-with-hardware' : '')} role="group" aria-label="MIX keyboard layout">
          {hardware && <><div className="board-case board-case-left" /><div className="board-case board-case-right" /></>}
          {geometry.keys.map((key) => {
            const id = key.row + ',' + key.column
            const code = keys[key.row * 6 + key.column] ?? 0
            const binding = displayBinding(code, label)
            const legend = <><span>{capLabels[binding.main] ?? binding.main}</span>{binding.detail && <span className="keycap-detail">{binding.detail}</span>}</>
            const active = selected?.kind === 'key' && selected.row === key.row && selected.column === key.column
            const classes = 'board-part keycap' + (active ? ' keycap-selected' : '') + (pressed?.has(id) ? ' keycap-pressed' : '') + (code < 2 ? ' keycap-empty' : '')
            const style = position(key.x, key.y, key.width - 0.13, key.height - 0.11, key.row >= 5, hardware, key.angle)
            return onSelect ? (
              <button type="button" className={classes} style={style} key={id}
                aria-label={binding.description + ', row ' + key.row + ', column ' + key.column}
                aria-pressed={active} title={formatKeycode(code)}
                onClick={() => onSelect({ kind: 'key', row: key.row, column: key.column })}>{legend}</button>
            ) : <span className={classes} style={style} key={id} title={formatKeycode(code)}>{legend}</span>
          })}
          {encoders.map((pair, index) => {
            const right = index === 1
            const title = right ? 'Right encoder' : 'Left encoder'
            const wheel = wheelMotion && pair.includes(wheelMotion) ? wheelDirections.get(wheelMotion) : undefined
            return <div className="board-part board-encoder" key={index} role="group" aria-label={title}
              style={position(right ? 13.38 : 2.4, 5.78, 2.16, 0.66, right, true)}>
              {([1, 0] as const).map((direction) => {
                const active = selected?.kind === 'encoder' && selected.index === index && selected.direction === direction
                const Icon = direction === 1 ? ArrowUp : ArrowDown
                const rotation = direction === 1 ? 'clockwise' : 'counterclockwise'
                const code = pair[direction]
                const count = code === undefined ? 0 : encoderEvents?.get(code) ?? 0
                const description = code === undefined ? rotation : displayBinding(code, label).description
                const legend = <><Icon aria-hidden="true" /><span>{code === undefined ? '—' : wheelDirections.has(code) ? 'Wheel' : label(code)}</span></>
                return onSelect ? <button type="button" key={direction} aria-pressed={active} title={description}
                  aria-label={`${title} ${rotation}`} onClick={() => onSelect({ kind: 'encoder', index, direction })}>{legend}</button>
                  : <div key={direction} title={description} data-seen={count > 0 || undefined}>
                    {legend}{count > 0 && <span className="sr-only">Seen ×{count}</span>}
                  </div>
              })}
              {wheel ? <wheel.Icon className="encoder-grip encoder-motion" role="img" aria-label={wheel.label} /> : <Grip className="encoder-grip" aria-hidden="true" />}
            </div>
          })}
          {trackpad && <BoardPad pad={trackpad} wheelMotion={wheelMotion} />}
        </div>
      </div>
      {caption && <p className="board-caption" role="status">{caption}</p>}
    </>
  )
}
