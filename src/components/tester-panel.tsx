// SPDX-License-Identifier: GPL-2.0-or-later
import { useEffect, useRef, useState } from 'react'
import { MatrixBoard } from '@/components/keyboard-board'
import { Button } from '@/components/ui/button'
import layout from '@/data/mix-layout.json'
import { labelKeycode } from '@/lib/keycodes'
import { readMixStatus, type MixStatus } from '@/lib/mix'
import type { VialDevice } from '@/lib/vial'

type TesterPanelProps = {
  device: VialDevice
  unlocked: boolean
  busy: boolean
  onUnlock: () => void
  onError: (message: string) => void
  layer: number
}

type Sample = {
  device: VialDevice
  layer: number
  keys: number[]
  encoders: [number, number][]
  pressed: ReadonlySet<string>
  trackpad: MixStatus | null
}

type ObservedInput = { device: VialDevice; layer: number; counts: ReadonlyMap<number, number> }
type PointerPosition = { x: number; y: number }

const mouseButtons = [209, 211, 210, 212, 213]
const keyCodes = [
  'Enter', 'Escape', 'Backspace', 'Tab', 'Space', 'Minus', 'Equal', 'BracketLeft', 'BracketRight',
  'Backslash', 'IntlHash', 'Semicolon', 'Quote', 'Backquote', 'Comma', 'Period', 'Slash', 'CapsLock',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12', 'PrintScreen',
  'ScrollLock', 'Pause', 'Insert', 'Home', 'PageUp', 'Delete', 'End', 'PageDown', 'ArrowRight',
  'ArrowLeft', 'ArrowDown', 'ArrowUp', 'NumLock', 'NumpadDivide', 'NumpadMultiply', 'NumpadSubtract',
  'NumpadAdd', 'NumpadEnter', 'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6',
  'Numpad7', 'Numpad8', 'Numpad9', 'Numpad0', 'NumpadDecimal',
]
const mediaCodes = new Map([
  ['AudioVolumeMute', 168], ['AudioVolumeUp', 169], ['AudioVolumeDown', 170],
  ['MediaTrackNext', 171], ['MediaTrackPrevious', 172], ['MediaStop', 173], ['MediaPlayPause', 174],
])

function browserKeycode(event: KeyboardEvent) {
  const media = mediaCodes.get(event.key) ?? mediaCodes.get(event.code)
  if (media !== undefined) return media

  const { code } = event
  if (/^Key[A-Z]$/.test(code)) return code.charCodeAt(3) - 'A'.charCodeAt(0) + 4
  if (/^Digit[0-9]$/.test(code)) return (Number(code[5]) + 9) % 10 + 30
  const index = keyCodes.indexOf(code)
  return index < 0 ? undefined : index + 40
}

function wheelKeycode({ deltaX, deltaY }: WheelEvent) {
  if (deltaX === 0 && deltaY === 0) return
  if (Math.abs(deltaY) >= Math.abs(deltaX)) return deltaY < 0 ? 217 : 218
  return deltaX < 0 ? 219 : 220
}

export function TesterPanel({ device, unlocked, busy, onUnlock, onError, layer }: TesterPanelProps) {
  const [started, setStarted] = useState(false)
  const [sample, setSample] = useState<Sample | null>(null)
  const [lastInput, setLastInput] = useState('')
  const [observed, setObserved] = useState<ObservedInput | null>(null)
  const [pointer, setPointer] = useState<PointerPosition | null>(null)
  const [lastButton, setLastButton] = useState('—')
  const [lastWheel, setLastWheel] = useState<number | null>(null)
  const [padOutput, setPadOutput] = useState('')
  const areaRef = useRef<HTMLDivElement>(null)
  const running = started && unlocked && !busy
  const current = running && sample?.device === device && sample.layer === layer ? sample : null
  const trackpad = current?.trackpad
  const counts = observed?.device === device && observed.layer === layer ? observed.counts : null

  useEffect(() => {
    if (!running) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    function stopOnError(error: unknown) {
      if (cancelled) return
      setStarted(false)
      setSample(null)
      onError(error instanceof Error ? error.message : 'The MIX tester could not read the keyboard.')
    }

    async function poll(keys: number[], encoders: [number, number][]) {
      if (cancelled) return
      try {
        const positions = await device.readMatrix()
        if (cancelled) return
        const status = device.info.trackpad ? await readMixStatus(device) : null
        if (cancelled) return
        const pressed = new Set(positions.map(({ row, column }) => row + ',' + column))
        setSample({ device, layer, keys, encoders, pressed, trackpad: status })
        timer = setTimeout(() => { void poll(keys, encoders) }, 80)
      } catch (error) {
        stopOnError(error)
      }
    }

    async function begin() {
      try {
        const keys = await device.readKeymap(layer)
        if (cancelled) return
        const encoders = await device.readEncoders(layer)
        if (!cancelled) await poll(keys, encoders)
      } catch (error) {
        stopOnError(error)
      }
    }

    void begin()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [device, layer, onError, running])

  useEffect(() => {
    const area = areaRef.current
    if (!running || !area) return
    const testArea = area
    let activityTimer: ReturnType<typeof setTimeout> | undefined

    function showPadOutput(name: string) {
      clearTimeout(activityTimer)
      setPadOutput(name)
      activityTimer = setTimeout(() => setPadOutput(''), 650)
    }

    function record(keycode: number | undefined, name: string) {
      setLastInput(name)
      if (keycode !== undefined) {
        setObserved((previous) => {
          const known = previous?.device === device && previous.layer === layer ? previous.counts : undefined
          const counts = new Map(known)
          counts.set(keycode, (counts.get(keycode) ?? 0) + 1)
          return { device, layer, counts }
        })
      }
    }

    function onKey(event: KeyboardEvent) {
      if (event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key === 'Unidentified') return
      const code = browserKeycode(event)
      record(code, code === undefined ? event.key : labelKeycode(code))
    }

    function onWheel(event: WheelEvent) {
      const code = wheelKeycode(event)
      if (code === undefined || event.ctrlKey) return
      if (event.composedPath().includes(testArea)) event.preventDefault()
      const name = labelKeycode(code)
      setLastWheel(code)
      showPadOutput('Scroll')
      record(code, name)
    }

    function onPointerMove(event: PointerEvent) {
      const bounds = testArea.getBoundingClientRect()
      if (bounds.width === 0 || bounds.height === 0) return
      setPointer({
        x: (event.clientX - bounds.left) / bounds.width * 100,
        y: (event.clientY - bounds.top) / bounds.height * 100,
      })
    }

    function onPointerDown(event: PointerEvent) {
      const code = mouseButtons[event.button]
      if (code === undefined) return
      if (event.button === 1) event.preventDefault()
      const name = labelKeycode(code)
      setLastButton(name)
      showPadOutput('Click')
      record(code, name)
    }

    function onContextMenu(event: MouseEvent) {
      event.preventDefault()
    }

    window.addEventListener('keydown', onKey)
    window.addEventListener('wheel', onWheel, { capture: true, passive: false })
    testArea.addEventListener('pointermove', onPointerMove)
    testArea.addEventListener('pointerdown', onPointerDown)
    testArea.addEventListener('contextmenu', onContextMenu)
    return () => {
      clearTimeout(activityTimer)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('wheel', onWheel, true)
      testArea.removeEventListener('pointermove', onPointerMove)
      testArea.removeEventListener('pointerdown', onPointerDown)
      testArea.removeEventListener('contextmenu', onContextMenu)
    }
  }, [device, layer, running])

  function toggle() {
    if (!unlocked) {
      onUnlock()
      return
    }
    setSample(null)
    setLastInput('')
    setObserved(null)
    setPointer(null)
    setLastButton('—')
    setLastWheel(null)
    setPadOutput('')
    setStarted(!started)
  }

  return (
    <section className="surface tester" aria-label="MIX hardware tester">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold">Hardware tester</h2>
          <p className="mt-1 text-sm text-muted-foreground" role="status">
            {!unlocked ? 'Unlock your MIX to test its hardware.' : busy && started ? 'Paused while the keyboard is busy.'
              : current ? 'Testing assignments for layer ' + layer + '.' : started ? 'Reading the connected MIX…'
                : 'Start testing to check the keys, rotary encoders, and trackpad.'}
          </p>
        </div>
        <Button type="button" size="sm" variant={started && unlocked ? 'outline' : 'default'} disabled={busy} onClick={toggle}>
          {!unlocked ? 'Unlock to test' : started ? 'Stop testing' : 'Start testing'}
        </Button>
      </div>

      <MatrixBoard keys={current?.keys ?? layout.layers[layer]} encoders={current?.encoders ?? Array.from({ length: device.info.encoders }, () => [])}
        pressed={current?.pressed} encoderEvents={running ? counts : null} wheelMotion={running ? lastWheel : null}
        trackpad={{ mode: 'test', active: running, areaRef,
          pointer: running ? pointer : null, touch: trackpad?.touch, scrolling: trackpad?.scrolling, dragging: trackpad?.dragging,
          output: running ? padOutput : '' }} />
      <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-xs">
        <div><dt className="text-muted-foreground">Keys pressed</dt><dd>{current?.pressed.size ?? '—'}</dd></div>
        <div><dt className="text-muted-foreground">Last browser input</dt><dd>{running && lastInput ? lastInput : '—'}</dd></div>
        <div><dt className="text-muted-foreground">Movement</dt><dd>{running && pointer ? 'Seen' : '—'}</dd></div>
        <div><dt className="text-muted-foreground">Last button</dt><dd>{running ? lastButton : '—'}</dd></div>
        <div><dt className="text-muted-foreground">Last wheel</dt><dd>{running && lastWheel !== null ? labelKeycode(lastWheel) : '—'}</dd></div>
      </dl>
      <p className="mt-4 text-xs text-muted-foreground">Wheel output works anywhere on this page. Use the trackpad drawing to test clicks.
        Encoder indicators match browser input, which can come from other keys or devices.</p>
      {!device.info.trackpad && <p className="mt-1 text-xs text-muted-foreground">Live touch, scroll, and drag indicators require MIX Enhanced firmware.</p>}
    </section>
  )
}
