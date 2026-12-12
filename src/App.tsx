import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  Activity, ArrowDownToLine, ArrowUpFromLine, Cable, ChevronDown, Command, Fingerprint, Heart,
  Keyboard, Layers3, LockKeyhole, Mouse, MousePointer2, Search, Settings2, UnlockKeyhole, Unplug, X, type LucideIcon,
} from 'lucide-react'
import { Tooltip } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { MatrixBoard, type KeySelection } from '@/components/keyboard-board'
import { BasicKeyboard } from '@/components/basic-keyboard'
import { KeycodeGroups } from '@/components/keycode-groups'
import { KeycodeEditor } from '@/components/keycode-editor'
import { assignmentRequiresUnlock, connectMix, type UnlockStatus, type VialDevice } from '@/lib/vial'
import { availableKeycodes, displayBinding, formatKeycode, keycodeCategories, labelKeycode, parseKeycode, type KeycodeCategory, type KeycodeOption } from '@/lib/keycodes'
import layout from '@/data/mix-layout.json'
import type { AdvancedTab } from '@/lib/vial-advanced'

const AdvancedPanel = lazy(async () => ({ default: (await import('@/components/advanced-panel')).AdvancedPanel }))
const TrackpadPanel = lazy(async () => ({ default: (await import('@/components/trackpad-panel')).TrackpadPanel }))
const TesterPanel = lazy(async () => ({ default: (await import('@/components/tester-panel')).TesterPanel }))

type Page = 'keymap' | 'trackpad' | 'matrix' | AdvancedTab
type Session =
  | { kind: 'idle'; reason?: string }
  | { kind: 'connecting' }
  | { kind: 'ready'; device: VialDevice; lock: UnlockStatus }

type InstallIntent = Event & { prompt(): Promise<unknown> }

const tools = [
  { id: 'keymap', label: 'Keymap', icon: Keyboard },
  { id: 'trackpad', label: 'Trackpad', icon: Mouse },
  { id: 'matrix', label: 'Tester', icon: Activity },
] as const
const advanced: [AdvancedTab, string][] = [
  ['macros', 'Macros'], ['tap-dance', 'Tap dance'], ['combos', 'Combos'],
  ['key-overrides', 'Key overrides'], ['alt-repeat', 'Alt repeat'], ['qmk-settings', 'QMK settings'],
]
const layerNames = ['Base', 'Function', 'Symbols', 'System']
const emptyKeys = Array.from({ length: 60 }, () => 0)

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try reconnecting the keyboard.'
}

function HeaderAction({ icon: Icon, label, disabled, onClick }: {
  icon: LucideIcon
  label: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <Button type="button" variant="outline" size="icon-sm" aria-label={label} disabled={disabled} onClick={onClick}>
          <Icon aria-hidden="true" />
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side="bottom" sideOffset={7}
          className="z-50 rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs font-medium text-popover-foreground shadow-sm">
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

function App() {
  const [session, setSession] = useState<Session>({ kind: 'idle' })
  const [installIntent, setInstallIntent] = useState<InstallIntent | null>(null)
  const [page, setPage] = useState<Page>('keymap')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [layer, setLayer] = useState(0)
  const [selection, setSelection] = useState<KeySelection>({ kind: 'key', row: 0, column: 0 })
  const [category, setCategory] = useState<KeycodeCategory>('Basic')
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [resultMessage, setResultMessage] = useState('')
  const [work, setWork] = useState(false)
  const [advancedWork, setAdvancedWork] = useState(false)
  const [unlockStatus, setUnlockStatus] = useState<UnlockStatus | null>(null)
  const [unlockRemaining, setUnlockRemaining] = useState(50)
  const [unlockError, setUnlockError] = useState('')
  const [deviceKeys, setDeviceKeys] = useState<{ device: VialDevice; layer: number; keys: number[]; encoders: [number, number][] } | null>(null)
  const [version, setVersion] = useState(0)
  const [restoreFile, setRestoreFile] = useState<File | null>(null)
  const requestId = useRef(0)
  const operation = useRef(false)
  const unlockAbort = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const device = session.kind === 'ready' ? session.device : null
  const unlocked = session.kind === 'ready' && session.lock.unlocked
  const unlocking = session.kind === 'ready' && session.lock.inProgress
  const busy = work || advancedWork || !!unlockStatus
  const current = device && deviceKeys?.device === device && deviceKeys.layer === layer ? deviceKeys : null
  const keys = current?.keys ?? emptyKeys
  const encoders = current?.encoders ?? []
  const code = selection.kind === 'key' ? keys[selection.row * 6 + selection.column] ?? 0
    : encoders[selection.index]?.[selection.direction] ?? 0

  const activeCode = draft ?? formatKeycode(code)
  let protectedAssignment = false
  try { protectedAssignment = assignmentRequiresUnlock(parseKeycode(activeCode)) } catch { /* The assignment editor validates when saving. */ }
  const pageTitle = tools.find((tool) => tool.id === page)?.label ?? advanced.find(([id]) => id === page)?.[1] ?? 'Keymap'

  function displayCode(value: number) {
    return device?.info.customKeycodes[value - 0x7e00]?.shortName.replace(/\n/g, ' ') ?? labelKeycode(value)
  }

  useEffect(() => {
    function onInstallIntent(event: Event) {
      if (!('prompt' in event) || typeof event.prompt !== 'function') return
      event.preventDefault()
      setInstallIntent(event as InstallIntent)
    }
    function onInstalled() { setInstallIntent(null) }
    window.addEventListener('beforeinstallprompt', onInstallIntent)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onInstallIntent)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  async function installApp() {
    if (!installIntent) return
    setInstallIntent(null)
    try { await installIntent.prompt() }
    catch { setMessage('Could not open the install prompt. Try the browser’s install menu.') }
  }

  useEffect(() => {
    if (!device || busy || unlocking || page !== 'keymap') return
    let cancelled = false
    Promise.all([device.readKeymap(layer), device.readEncoders(layer)]).then(([values, knobs]) => {
      if (!cancelled) setDeviceKeys({ device, layer, keys: values, encoders: knobs })
    }).catch((error: unknown) => { if (!cancelled) setMessage(errorMessage(error)) })
    return () => { cancelled = true }
  }, [device, layer, version, busy, unlocking, page])

  async function connect() {
    if (session.kind !== 'idle') return
    const id = ++requestId.current
    setMessage('')
    setResultMessage('')
    setSession({ kind: 'connecting' })
    try {
      const connected = await connectMix(() => {
        if (id !== requestId.current) return
        ++requestId.current
        unlockAbort.current?.abort()
        setUnlockStatus(null)
        setRestoreFile(null)
        setDeviceKeys(null)
        setSession({ kind: 'idle', reason: 'MIX disconnected. Reconnect USB, then select Connect keyboard.' })
      })
      if (id !== requestId.current || !connected) {
        if (connected) await connected.close()
        if (id === requestId.current) setSession({ kind: 'idle' })
        return
      }
      const lock = await connected.getUnlockStatus()
      if (id !== requestId.current) return
      setSession({ kind: 'ready', device: connected, lock })
      setPage('keymap')
      setShowAdvanced(false)
      setDraft(null)
      setSelection({ kind: 'key', row: 0, column: 0 })
      if (layer >= connected.info.layers) setLayer(0)
    } catch (error) {
      if (id !== requestId.current) return
      setSession({ kind: 'idle' })
      setMessage(errorMessage(error))
    }
  }

  async function perform(action: () => Promise<void>, notice = '') {
    if (operation.current || busy) return
    operation.current = true
    const id = requestId.current
    setWork(true)
    setMessage('')
    setResultMessage('')
    try {
      await action()
      if (id === requestId.current && notice) setResultMessage(notice)
    } catch (error) {
      if (id === requestId.current) setMessage(errorMessage(error))
    } finally {
      operation.current = false
      setWork(false)
    }
  }

  async function unlock() {
    if (!device || busy || operation.current) return
    const id = requestId.current
    const wire = new AbortController()
    try {
      operation.current = true
      setWork(true)
      setMessage('')
      setUnlockError('')
      setUnlockRemaining(50)
      const lock = await device.getUnlockStatus()
      if (id !== requestId.current) return
      if (lock.unlocked) {
        setSession({ kind: 'ready', device, lock })
        return
      }
      unlockAbort.current = wire
      setUnlockStatus(lock)
      await device.unlock(setUnlockRemaining, wire.signal)
      if (id === requestId.current) {
        setSession({ kind: 'ready', device, lock: await device.getUnlockStatus() })
        setUnlockStatus(null)
        setResultMessage('Keyboard unlocked.')
      }
    } catch (error) {
      if (id !== requestId.current) return
      const lock = await device.getUnlockStatus().catch(() => null)
      if (lock) setSession({ kind: 'ready', device, lock })
      if (!wire.signal.aborted) {
        setUnlockError(errorMessage(error))
        setMessage(errorMessage(error))
      } else if (lock?.inProgress) {
        setMessage('Unlock is still pending on the keyboard. Resume unlock or reconnect USB.')
      }
    } finally {
      unlockAbort.current = null
      operation.current = false
      setWork(false)
    }
  }

  function go(next: Page) {
    if (busy) return
    setMessage('')
    setResultMessage('')
    setShowAdvanced(advanced.some(([id]) => id === next))
    setDraft(null)
    setPage(next)
  }

  function changeLayer(index: number) {
    setDraft(null)
    setLayer(index)
  }

  async function applyKey() {
    if (!device || !current) return
    if (protectedAssignment && !unlocked) { await unlock(); return }
    await perform(async () => {
      const value = parseKeycode(activeCode)
      if (selection.kind === 'key') {
        await device.writeKey(layer, selection.row, selection.column, value)
      } else {
        await device.writeEncoder(layer, selection.index, selection.direction, value)
      }
      setDraft(null)
      setVersion((previous) => previous + 1)
    }, 'Assignment saved.')
  }

  const brand = <span className="brand"><strong>MIX</strong><span>Configurator</span></span>
  const headerControls = (
    <Tooltip.Provider delayDuration={250}>
      <div className="header-controls">
        <span className="connection-status" role="status" data-connected={!!device}>
          <span className="sr-only">{device ? 'Connected' : session.kind === 'connecting' ? 'Connecting' : 'Disconnected'}</span>
        </span>
        {device && <>
          <HeaderAction icon={Unplug} label="Disconnect" disabled={busy}
            onClick={() => void perform(async () => {
              await device.close()
              ++requestId.current
              setSession({ kind: 'idle' })
              setDeviceKeys(null)
              setRestoreFile(null)
            })} />
          <HeaderAction icon={unlocked ? UnlockKeyhole : LockKeyhole} disabled={busy}
            label={unlocked ? 'Lock' : unlocking ? 'Resume unlock' : 'Unlock'} onClick={() => {
              if (!unlocked) void unlock()
              else void perform(async () => {
                await device.lock()
                setSession({ kind: 'ready', device, lock: await device.getUnlockStatus() })
              })
            }} />
        </>}
        {installIntent && <HeaderAction icon={ArrowDownToLine} label="Install app"
          disabled={busy || session.kind === 'connecting'} onClick={() => void installApp()} />}
      </div>
    </Tooltip.Provider>
  )
  const footer = <footer className="site-footer">
    <span>Made with <Heart size={12} role="img" aria-label="love" /> by <a href="https://oscarrc.me/" target="_blank" rel="noopener">Oscar R.C.</a></span>
    <span className="footer-separator" aria-hidden="true" />
    <span>MIX keyboard by <a href="https://cubekb.com/" target="_blank" rel="noopener">Cubekb studio</a></span>
  </footer>
  const connectionError = session.kind === 'idle' ? session.reason ?? message : ''

  if (!device) return (
    <div className="app-shell connection-shell">
      <header className="site-header"><div className="site-header-inner">{brand}{headerControls}</div></header>
      <main className="connection-screen" aria-busy={session.kind === 'connecting'}>
        <div className="connection-content">
          <div className="connection-symbol" aria-hidden="true"><Cable size={25} strokeWidth={1.5} /></div>
          <p className="connection-kicker" role="status">{session.kind === 'connecting' ? 'Connecting' : 'Awaiting connection'}</p>
          <h1>Connect your MIX</h1>
          <p>Plug your keyboard in over USB, then select it in the browser’s device picker.</p>
          <Button size="lg" className="connect-button" disabled={session.kind === 'connecting'} onClick={() => void connect()}>
            {session.kind === 'connecting' ? 'Connecting…' : 'Connect keyboard'}
          </Button>
          {connectionError && <p className="connection-error" role="alert">{connectionError}</p>}
        </div>
      </main>
      {footer}
    </div>
  )

  const search = query.trim().toLowerCase()
  const options = availableKeycodes(device.info)
  const assigned = displayBinding(code, displayCode)
  const pickKeycode = (option: KeycodeOption) => setDraft(option.masked
    ? option.id.replace('(kc)', '(' + formatKeycode((code & 0xff) > 1 ? code & 0xff : 4) + ')') : option.id)

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="site-header-inner">
          <a className="brand-link" href="#keymap" onClick={(event) => { event.preventDefault(); go('keymap') }}>{brand}</a>
          <nav className="primary-nav" aria-label="Configurator">
          {tools.map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} disabled={busy} className={'nav-item' + (page === id ? ' nav-active' : '')}
              aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}><Icon size={17} />{label}</button>
          ))}
          <button type="button" className={'nav-item advanced-toggle' + (advanced.some(([id]) => id === page) ? ' nav-active' : '')}
            aria-expanded={showAdvanced} disabled={busy}
            onClick={() => setShowAdvanced((value) => !value)}>
            <Settings2 size={17} />Advanced<ChevronDown size={13} className={showAdvanced ? 'rotate-180' : ''} />
          </button>
          </nav>
          {headerControls}
        </div>
        {showAdvanced && <nav className="secondary-nav" aria-label="Advanced editors">
          {advanced.map(([id, label]) => (
            <button type="button" key={id} disabled={busy} className={'nav-item' + (page === id ? ' nav-active' : '')}
              aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>{label}</button>
          ))}
        </nav>}
      </header>

      <main className="content">
          <div className="page-heading">
            <div>
              <h1>{pageTitle}</h1>
              {(page === 'keymap' || page === 'trackpad' || page === 'matrix') &&
                <p>{page === 'keymap' ? 'Assign keys and encoders across your MIX layers.'
                : page === 'trackpad' ? 'Configure pointer response, gestures, and Automatic Mouse Layer.'
                : 'Check keys, rotary encoders, and trackpad input.'}</p>}
            </div>
            {page === 'keymap' && <div className="page-actions">
              <input ref={inputRef} type="file" accept=".vil,application/json" hidden aria-label="Choose a Vial layout file"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) setRestoreFile(file)
                  event.target.value = ''
                }} />
              <Button variant="outline" disabled={!device || busy || unlocking} onClick={() => inputRef.current?.click()}><ArrowUpFromLine />Import</Button>
              <Button variant="outline" disabled={!device || busy || unlocking} onClick={() => {
                if (device) void perform(async () => (await import('@/lib/layout-file')).downloadVialLayout(device), 'Vial layout exported.')
              }}><ArrowDownToLine />Export</Button>
            </div>}
          </div>

          {message && <div className="notice notice-error" role="alert"><span>{message}</span><button aria-label="Dismiss error" onClick={() => setMessage('')}><X size={15} /></button></div>}
          {resultMessage && <div className="notice notice-success" role="status"><span>{resultMessage}</span><button aria-label="Dismiss message" onClick={() => setResultMessage('')}><X size={15} /></button></div>}

          {page === 'keymap' && (
            <>
              <div className="keymap-grid">
                <section className="surface board-surface">
                  <div className="surface-heading">
                    <div><h2>Keyboard layout</h2><p>{device.info.trackpad ? 'MIX Enhanced' : 'Vial firmware'}</p></div>
                    <div className="layer-display"><Layers3 size={15} />{device.info.layers} layers</div>
                  </div>
                  <div className="layer-picker" aria-label="Keyboard layers">
                    {Array.from({ length: device.info.layers }, (_, index) => (
                      <button type="button" key={index} aria-label={'Layer ' + index}
                        aria-pressed={layer === index} disabled={busy}
                        title={layerNames[index] ?? 'Layer ' + index}
                        className={layer === index ? 'layer-active' : ''}
                        onClick={() => changeLayer(index)}>{index.toString().padStart(2, '0')}</button>
                    ))}
                  </div>
                  <MatrixBoard keys={keys} encoders={encoders} selected={selection} label={displayCode}
                    trackpad={{ mode: 'preview' }}
                    caption={!current ? 'Reading layer…' : undefined}
                    onSelect={(next) => { if (!busy) { setSelection(next); setDraft(null) } }} />
                </section>

                <section className="surface inspector">
                  <div className="inspector-heading"><h2>Assignment</h2><MousePointer2 size={16} /></div>
                  <div className="selected-summary">
                    <div className="selected-cap">{assigned.main}</div>
                    <div><strong>{assigned.detail ? assigned.description : selection.kind === 'key' ? 'Key' : 'Encoder'}</strong>
                      <p>{selection.kind === 'key' ? 'Row ' + (selection.row + 1) + ' · Column ' + (selection.column + 1)
                        : (selection.index === 0 ? 'Left' : 'Right') + ' · ' + (selection.direction === 0 ? 'Counterclockwise' : 'Clockwise')}</p>
                    </div>
                  </div>
                  <KeycodeEditor label="Assignment" value={activeCode} options={options} layers={device.info.layers}
                    onChange={setDraft} disabled={busy || unlocking || !current} />
                  <Button className="w-full" disabled={!current || busy || unlocking}
                    onClick={() => void applyKey()}>
                    {protectedAssignment && !unlocked ? <LockKeyhole /> : <Command />}
                    {protectedAssignment && !unlocked ? 'Unlock to assign' : 'Apply assignment'}
                  </Button>
                </section>
              </div>

              <section className="surface palette">
                <div className="palette-heading">
                  <h2>Keycodes</h2>
                  <div className="search-field"><Search size={16} /><Input aria-label="Search keycodes" placeholder="Search keycodes" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
                </div>
                <div className="category-picker" aria-label="Keycode categories">
                  {keycodeCategories.map((name) => <button type="button" key={name}
                    aria-pressed={!search && category === name}
                    className={!search && category === name ? 'category-active' : ''}
                    onClick={() => { setCategory(name); setQuery('') }}>{name}</button>)}
                </div>
                {!search && category === 'Basic' ? <BasicKeyboard options={options.filter((option) => option.group === 'Basic')}
                  disabled={busy || !current} onPick={pickKeycode} /> : <KeycodeGroups options={options} category={category}
                  search={search} disabled={busy || !current} onPick={pickKeycode} />}
              </section>
            </>
          )}

          {page === 'trackpad' && <Suspense fallback={<p role="status">Loading Trackpad…</p>}><TrackpadPanel device={unlocking ? null : device} unlocked={unlocked} busy={busy}
            onError={setMessage} onUnlock={() => void unlock()} onBusyChange={setAdvancedWork}
            onEditLayer={(index) => { changeLayer(index); go('keymap') }} /></Suspense>}
          {page === 'matrix' && <Suspense fallback={<p role="status">Loading tester…</p>}>
            <TesterPanel device={device} unlocked={unlocked} busy={busy || unlocking} layer={layer}
              onUnlock={() => void unlock()} onError={setMessage} />
          </Suspense>}
          {page !== 'keymap' && page !== 'trackpad' && page !== 'matrix' && (
            <Suspense fallback={<p role="status">Loading editor…</p>}><AdvancedPanel key={page} device={unlocking ? null : device} tab={page} unlocked={unlocked} busy={busy}
              onUnlock={() => void unlock()} onError={setMessage} onBusyChange={setAdvancedWork} /></Suspense>
          )}
      </main>
      {footer}

      <Dialog open={unlockStatus !== null} onOpenChange={(open) => {
        if (!open) { unlockAbort.current?.abort(); setUnlockStatus(null) }
      }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Unlock your MIX</DialogTitle>
            <DialogDescription>Hold the highlighted keys together on your physical keyboard until the device unlocks.</DialogDescription>
          </DialogHeader>
          <div className="unlock-keys">
            {unlockStatus?.keys.map(({ row, column }) => (
              <kbd key={row + ',' + column}>{labelKeycode(layout.layers[0][row * 6 + column])}</kbd>
            ))}
          </div>
          <MatrixBoard keys={layout.layers[0]} encoders={[]} pressed={new Set(
            unlockStatus?.keys.map(({ row, column }) => row + ',' + column),
          )} />
          <progress className="unlock-progress" max={50} value={50 - unlockRemaining} aria-label="Physical unlock progress" />
          {unlockError && <p role="alert" className="text-sm text-destructive">{unlockError}</p>}
          <Button variant="outline" onClick={() => { unlockAbort.current?.abort(); setUnlockStatus(null) }}>Close</Button>
        </DialogContent>
      </Dialog>

      <Dialog open={!!restoreFile} onOpenChange={(open) => { if (!open) setRestoreFile(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import Vial layout</DialogTitle>
            <DialogDescription>{restoreFile?.name} will replace the layout and saved settings it contains.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => setRestoreFile(null)}>Cancel</Button>
            <Button disabled={!device || busy} onClick={() => {
              if (!unlocked) { void unlock(); return }
              if (!device || !restoreFile) return
              const file = restoreFile
              setRestoreFile(null)
              void perform(async () => {
                if (file.size > 1_048_576) throw new Error('Choose a Vial layout under 1 MiB.')
                const { prepareVialLayout } = await import('@/lib/layout-file')
                const restore = await prepareVialLayout(device, await file.text())
                await restore()
                setVersion((value) => value + 1)
                setDraft(null)
              }, 'Layout restored.')
            }}><Fingerprint />{unlocked ? 'Restore layout' : 'Unlock to restore'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default App
