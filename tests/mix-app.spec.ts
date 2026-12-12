// SPDX-License-Identifier: GPL-2.0-or-later
import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
const factory: { layers: number[][]; encoders: number[][][] } = JSON.parse(
  await readFile(new URL('../src/data/mix-layout.json', import.meta.url), 'utf8'),
)
const mixSchema: { default: number }[] = JSON.parse(
  await readFile(new URL('../src/data/trackpad-fields.json', import.meta.url), 'utf8'),
)

async function installKeyboard(page: Page, mode: 'enhanced' | 'stock') {
  const definition = [...await readFile(new URL('./fixtures/mix-' + mode + '.xz', import.meta.url))]
  await page.addInitScript(({ definition, keys, encoders, settings }) => {
    let unlocked = false
    let unlocking = false
    let held = false
    let layerWrites = 0
    let touch = false
    let polls = 0
    let writes = 0
    let revision = 0
    let value = Uint8Array.from(settings)
    const staged = new Uint8Array(value.length)
    const macros = new Uint8Array(64)
    const entries = new Map<number, number[]>()
    const qmk = new Map([[2, 50], [3, 0], [5, 1200], [7, 200], [9, 300], [18, 0], [19, 80], [20, 5],
      [21, 0], [22, 1], [23, 0], [24, 0], [25, 200], [26, 0], [27, 0]])
    const wire = new EventTarget()
    const hid = new EventTarget()
    function output(device: object, bytes: Uint8Array) {
      wire.dispatchEvent(Object.assign(new Event('inputreport'), {
        device, reportId: 0, data: new DataView(bytes.buffer),
      }))
    }
    const unlockKeys = [0, 0, 5, 5, 9, 0, 4, 5]
    const device = Object.assign(wire, {
      vendorId: 0xfeed, productId: 0x1213, productName: 'MIX test fixture',
      collections: [{ usagePage: 0xff60, usage: 0x61 }], opened: false,
      async open() { this.opened = true },
      async close() { this.opened = false },
      async sendReport(id: number, bytes: Uint8Array) {
        if (id !== 0 || bytes.length !== 32) throw new Error('Invalid HID output report.')
        const reply = bytes.slice()
        const view = new DataView(reply.buffer)
        const [prefix, op, sub, index] = bytes
        if (prefix === 0xfe) {
          if (op === 0x00) {
            reply.fill(0)
            view.setUint32(0, 6, true)
            view.setBigUint64(4, 0xa77ef8b9c7ce4b6dn, true)
          } else if (op === 0x01) {
            reply.fill(0)
            view.setUint32(0, definition.length, true)
          } else if (op === 0x02) {
            reply.fill(0)
            const offset = (sub + 256 * index) * 32
            reply.set(definition.slice(offset, offset + 32))
          } else if (op === 0x03) {
            reply.fill(0)
            const pair = encoders[sub][index]
            view.setUint16(0, pair[0])
            view.setUint16(2, pair[1])
          } else if (op === 0x04 && (unlocked || view.getUint16(5) !== 0x7c00)) {
            encoders[sub][index][bytes[4]] = view.getUint16(5)
            layerWrites++
          } else if (op === 0x05) {
            reply.fill(0xff)
            reply[0] = Number(unlocked)
            reply[1] = Number(unlocking)
            reply.set(unlockKeys, 2)
          } else if (op === 0x06) {
            unlocking = true
            polls = 0
          } else if (op === 0x07) {
            if (held && ++polls >= 3) {
              unlocking = false
              unlocked = true
            }
            reply[0] = Number(unlocked)
            reply[1] = Number(unlocking)
            reply[2] = 50 - Math.min(50, Math.max(0, polls) * 17)
          } else if (op === 0x08) {
            unlocked = false
            held = false
          } else if (op === 0x09) {
            const cursor = view.getUint16(2, true)
            reply.fill(0xff)
            const ids = [...qmk.keys()].filter((id) => id > cursor)
            ids.forEach((id, i) => view.setUint16(i * 2, id, true))
          } else if (op === 0x0a || op === 0x0b) {
            const qsid = view.getUint16(2, true)
            if (op === 0x0b && unlocked) qmk.set(qsid, view.getUint16(4, true))
            reply.fill(0)
            view.setUint16(1, qmk.get(qsid) ?? 0, true)
          } else if (op === 0x0d) {
            reply.fill(0)
            if (sub === 0) reply.set([12, 8, 8, 4])
            else if (sub % 2 === 1) reply.set(entries.get(sub) ?? Array(10).fill(0), 1)
            else if (unlocked) entries.set(sub - 1, [...bytes.slice(4, 14)])
            else reply[0] = 1
          }
        } else if (prefix === 0x01) view.setUint16(1, 9)
        else if (prefix === 0x11) reply[1] = 16
        else if (prefix === 0x12) {
          const start = view.getUint16(1) / 2
          for (let n = 0; n < index / 2; n++) view.setUint16(4 + n * 2, keys[start + n])
        } else if (prefix === 0x04 || prefix === 0x05) {
          const i = op * 60 + sub * 6 + index
          if (prefix === 0x05) { keys[i] = view.getUint16(4); layerWrites++ }
          if (prefix === 0x04) view.setUint16(4, keys[i])
        } else if (prefix === 0x02 && op === 0x03) {
          reply[4] = held ? 2 : 0
        } else if (prefix === 0x0c) reply[1] = 8
        else if (prefix === 0x0d) view.setUint16(1, macros.length)
        else if (prefix === 0x0e) reply.set(macros.subarray(view.getUint16(1), view.getUint16(1) + index), 4)
        else if (prefix === 0x0f && unlocked) macros.set(bytes.subarray(4, 4 + index), view.getUint16(1))
        else if (prefix === 0x7d) {
          const operation = bytes[4]
          const offset = bytes[6]
          const length = bytes[7]
          if (operation >= 2 && operation <= 5 && !unlocked) reply[5] = 2
          else if (operation === 0) {
            reply[7] = 8
            reply.set([1, value.length, 16, 1], 8)
            view.setUint32(12, revision, true)
          } else if (operation === 1) reply.set(value.slice(offset, offset + length), 8)
          else if (operation === 2) staged.set(bytes.subarray(8, 8 + length), offset)
          else if (operation === 3) {
            if (view.getUint32(8, true) !== revision) reply[5] = 6
            else { value = staged.slice(); revision++; writes++ }
          } else if (operation === 6) {
            reply[7] = 10
            reply.set([0, 1, Number(touch), 0, 0, 4, 0, 3, 0, 0], 8)
          }
        }
        queueMicrotask(() => output(this, reply))
      },
    })
    Object.assign(hid, {
      requestDevice: async () => [device],
    })
    Object.defineProperty(navigator, 'hid', { value: hid, configurable: true })
    Object.defineProperty(window, 'mixFixture', { value: {
      hold: () => { held = true },
      touch: () => { touch = true },
      counters: () => ({ layerWrites, writes }),
      disconnect: () => { hid.dispatchEvent(Object.assign(new Event('disconnect'), { device })) },
    } })
  }, {
    definition, keys: factory.layers.flat(), encoders: factory.encoders,
    settings: mixSchema.flatMap((field) => [field.default & 255, field.default >>> 8]),
  })
}

test('keymap edits work while locked and protected settings require physical unlock', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await installKeyboard(page, 'enhanced')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Connect your MIX' })).toBeVisible()
  const credits = page.getByRole('contentinfo')
  await expect(credits.getByRole('link', { name: 'Oscar R.C.' })).toHaveAttribute('href', 'https://oscarrc.me/')
  await expect(credits.getByRole('link', { name: 'Cubekb studio' })).toHaveAttribute('href', 'https://cubekb.com/')
  for (const link of await credits.getByRole('link').all()) await expect(link).toHaveAttribute('target', '_blank')
  await expect(page.getByRole('navigation', { name: 'Configurator' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Connect keyboard' }).click()
  await expect(page.getByRole('banner').getByRole('status')).toHaveText('Connected')
  await expect(credits).toBeVisible()
  const qwerty = page.getByRole('region', { name: 'Full-size QWERTY keyboard' })
  const q = qwerty.getByRole('button', { name: 'Q KC_Q', exact: true })
  const w = qwerty.getByRole('button', { name: 'W KC_W', exact: true })
  await expect(q).toBeEnabled()
  const [qBox, wBox] = await Promise.all([q.boundingBox(), w.boundingBox()])
  expect(wBox!.x).toBeGreaterThan(qBox!.x)
  expect(wBox!.y).toEqual(qBox!.y)
  await expect(qwerty.getByRole('button', { name: '7 KC_KP_7', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Extra keys' })).toBeVisible()
  await w.click()
  await expect(page.getByLabel('QMK keycode')).toHaveValue('KC_W')
  await page.getByLabel('QMK keycode').fill('KC_B')
  await page.getByRole('button', { name: 'Apply assignment' }).click()
  await expect(page.getByRole('button', { name: 'B, row 0, column 0' })).toBeVisible()
  const board = page.getByRole('group', { name: 'MIX keyboard layout' })
  await board.getByRole('button', { name: 'Left encoder clockwise' }).click()
  await page.getByLabel('QMK keycode').fill('KC_C')
  await page.getByRole('button', { name: 'Apply assignment' }).click()
  await expect(board.getByRole('button', { name: 'Left encoder clockwise' })).toContainText('C')
  await expect(board.getByRole('region', { name: 'Trackpad', exact: true })).toBeVisible()
  expect(await page.evaluate('window.mixFixture.counters()')).toEqual({ layerWrites: 2, writes: 0 })
  await expect(page.getByRole('button', { name: 'Unlock', exact: true })).toBeVisible()
  await board.getByRole('button', { name: 'B, row 0, column 0' }).click()
  await page.getByLabel('QMK keycode').fill('QK_BOOT')
  await page.getByRole('button', { name: 'Unlock to assign' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('dialog')).toContainText('Hold the highlighted keys')
  await page.evaluate('window.mixFixture.hold()')
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await page.getByLabel('QMK keycode').fill('KC_B')
  await page.getByLabel('Behavior', { exact: true }).selectOption('mod-tap')
  await page.getByLabel('Modifier side').selectOption('right')
  await page.getByRole('button', { name: 'Tap key: B' }).click()
  await page.getByPlaceholder('Search or type a QMK keycode').fill('KC_END')
  await page.getByRole('option', { name: /End KC_END/ }).click()
  await expect(page.getByLabel('QMK keycode')).toHaveValue('RCTL_T(KC_END)')
  await page.getByRole('button', { name: 'Apply assignment' }).click()
  const modTap = page.getByRole('button', { name: 'Tap End, hold Right Ctrl, row 0, column 0' })
  await expect(modTap).toBeVisible()
  await expect(modTap).toContainText('RCtrl')
  await page.screenshot({ path: testInfo.outputPath('mix-react-desktop.png'), fullPage: true })
  await page.screenshot({ path: testInfo.outputPath('pwa-keymap-wide.png') })
  await page.getByLabel('QMK keycode').fill('LT(2,KC_ENT)')
  await expect(page.getByLabel('Hold layer', { exact: true })).toHaveValue('2')
  await page.getByRole('button', { name: 'Apply assignment' }).click()
  await expect(page.getByRole('button', { name: 'Tap Enter, hold Layer 2, row 0, column 0' })).toBeVisible()
  await page.getByRole('button', { name: 'Trackpad', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Pointer', exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('mix-react-trackpad.png'), fullPage: true })
  await page.screenshot({ path: testInfo.outputPath('pwa-trackpad-wide.png') })
  await page.getByRole('button', { name: 'Programming preset' }).click()
  await page.getByRole('button', { name: 'Apply and save' }).click()
  await expect(page.getByText(/Settings applied/)).toBeVisible()
  expect(await page.evaluate('window.mixFixture.counters()')).toEqual({ layerWrites: 4, writes: 1 })
  await page.getByRole('button', { name: 'Advanced', exact: true }).click()
  await page.getByRole('button', { name: 'Macros', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Macro M0' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('mix-react-macros.png'), fullPage: true })
  await page.getByRole('button', { name: 'Tap dance', exact: true }).click()
  await page.getByRole('button', { name: 'Tap: No key', exact: true }).click()
  await page.getByPlaceholder('Search or type a QMK keycode').fill('KC_ESC')
  await page.getByRole('option', { name: /KC_ESC/ }).press('Enter')
  await expect(page.getByRole('button', { name: /Tap: Esc/i })).toBeVisible()
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(page.getByText('Saved to keyboard.')).toBeVisible()
  await page.getByRole('button', { name: 'QMK settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Tap-Hold' }).click()
  await expect(page.getByRole('tab', { name: 'Tap-Hold' })).toHaveAttribute('aria-selected', 'true')
  await page.getByLabel('Tapping Term', { exact: true }).fill('220')
  await page.screenshot({ path: testInfo.outputPath('mix-react-qmk.png'), fullPage: true })
  await page.getByRole('tab', { name: 'Tap-Hold' }).press('End')
  await expect(page.getByRole('tab', { name: 'Mouse keys' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Mouse keys' }).press('ArrowLeft')
  await page.getByRole('tab', { name: 'One Shot Keys' }).press('ArrowLeft')
  await expect(page.getByRole('tab', { name: 'Combo' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByLabel('Tapping Term', { exact: true })).toBeHidden()
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(page.getByText('Saved to keyboard.')).toBeVisible()
  await page.getByRole('tab', { name: 'Tap-Hold' }).click()
  await expect(page.getByLabel('Tapping Term', { exact: true })).toHaveValue('220')
  await page.getByRole('button', { name: 'Keymap', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('mix-layout.vil')
  const json = await readFile(await file.path(), 'utf8')
  expect(json).toContain('"uid": ' + 0xa77ef8b9c7ce4b6dn.toString())
  expect(JSON.parse(json).layout[0][0][0]).toBe('LT2(KC_ENTER)')
  expect(JSON.parse(json).encoder_layout[0][0][1]).toBe('KC_C')
  expect(JSON.parse(json).tap_dance[0][0]).toBe('KC_ESCAPE')
  await page.getByRole('button', { name: 'Tester', exact: true }).click()
  await page.getByRole('button', { name: 'Start testing' }).click()
  await expect(page.getByText('Testing assignments for layer 0.')).toBeVisible()
  await page.keyboard.press('KeyC')
  await expect(board.getByRole('group', { name: 'Left encoder' })).toContainText('Seen ×1')
  await page.evaluate('window.mixFixture.touch()')
  const area = board.getByRole('region', { name: 'Trackpad test area' })
  await expect(area).toContainText('Touch')
  await page.screenshot({ path: testInfo.outputPath('mix-react-tester.png'), fullPage: true })
  await page.getByRole('heading', { name: 'Hardware tester' }).hover()
  await page.mouse.wheel(0, -31)
  await expect(board.getByRole('group', { name: 'Right encoder' }).getByRole('img', { name: 'Scroll up' })).toBeVisible()
  await expect(page.getByText('Last wheel').locator('..')).toContainText('Mouse Wheel Up')
  await area.hover()
  await area.click()
  await page.mouse.wheel(0, 31)
  await expect(board.getByRole('group', { name: 'Right encoder' }).getByRole('img', { name: 'Scroll down' })).toBeVisible()
  await expect(area).toContainText('Scroll down')
  await expect(page.getByText('Movement').locator('..')).toContainText('Seen')
  await expect(page.getByText('Last button').locator('..')).not.toContainText('—')
  await expect(page.getByText('Last wheel').locator('..')).not.toContainText('—')
  await page.evaluate('window.mixFixture.disconnect()')
  await expect(page.getByRole('heading', { name: 'Connect your MIX' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('MIX disconnected')
  expect(errors).toEqual([])
})

test('stock MIX retains Vial keymaps and describes unavailable Trackpad settings', async ({ page }) => {
  await installKeyboard(page, 'stock')
  await page.goto('/')
  await page.getByRole('button', { name: 'Connect keyboard' }).click()
  await expect(page.getByText('Vial firmware', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Trackpad', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'MIX Enhanced firmware required' })).toBeVisible()
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Connect your MIX' })).toBeVisible()
})

test('Install app opens the browser prompt on demand', async ({ page }) => {
  await installKeyboard(page, 'stock')
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Connect your MIX' })).toBeVisible()
  const header = page.getByRole('banner')
  const status = header.getByRole('status')
  await expect(status).toHaveText('Disconnected')
  await expect(status).toHaveCSS('background-color', 'rgb(245, 157, 149)')
  const defaultAllowed = await page.evaluate(() => {
    const intent = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      async prompt() { document.documentElement.dataset.installPromptOpened = 'true' },
    })
    return window.dispatchEvent(intent)
  })
  expect(defaultAllowed).toBe(false)
  await expect(page.locator('html')).not.toHaveAttribute('data-install-prompt-opened')
  const install = header.getByRole('button', { name: 'Install app', exact: true })
  await expect(install).toBeVisible()
  await page.getByRole('button', { name: 'Connect keyboard' }).click()
  await expect(status).toHaveText('Connected')
  await expect(status).toHaveCSS('background-color', 'rgb(147, 200, 169)')
  const controls = header.locator('.header-controls').locator(':scope > *')
  await expect(controls).toHaveCount(4)
  await expect(controls.nth(0)).toHaveRole('status')
  await expect(controls.nth(1)).toHaveAccessibleName('Disconnect')
  await expect(controls.nth(2)).toHaveAccessibleName('Unlock')
  await expect(controls.nth(3)).toHaveAccessibleName('Install app')
  await expect(header.getByRole('button').and(header.locator('.header-controls button'))).toHaveText(['', '', ''])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await controls.nth(1).hover()
  await expect(page.getByRole('tooltip')).toHaveText('Disconnect')
  await page.mouse.move(0, 0)
  await controls.nth(2).focus()
  await expect(page.getByRole('tooltip')).toHaveText('Unlock')
  await install.hover()
  await expect(page.getByRole('tooltip')).toHaveText('Install app')
  await install.click()
  await expect(page.locator('html')).toHaveAttribute('data-install-prompt-opened', 'true')
  await expect(install).toBeHidden()
})

test('the cached app opens and configures a MIX offline', async ({ page, context }) => {
  await installKeyboard(page, 'enhanced')
  await page.goto('/')
  const manifestLink = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifestLink).toBeTruthy()
  const manifest = await page.request.get(new URL(manifestLink!, page.url()).href)
  expect(await manifest.json()).toMatchObject({ name: 'MIX Configurator', display: 'standalone' })
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Connect your MIX' })).toBeVisible()
  await page.getByRole('button', { name: 'Connect keyboard' }).click()
  await expect(page.getByRole('button', { name: 'Apply assignment' })).toBeEnabled()
  await page.getByLabel('QMK keycode').fill('KC_B')
  await page.getByRole('button', { name: 'Apply assignment' }).click()
  await expect(page.getByRole('button', { name: 'B, row 0, column 0' })).toBeVisible()
  await page.getByRole('button', { name: 'Trackpad', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Pointer', exact: true })).toBeVisible()
})

test('keycode categories group related actions and keep them assignable', async ({ page }, testInfo) => {
  await installKeyboard(page, 'enhanced')
  await page.goto('/')
  await page.getByRole('button', { name: 'Connect keyboard' }).click()
  await page.getByRole('button', { name: 'Layers', exact: true }).click()
  const momentary = page.getByRole('region', { name: 'Momentary', exact: true })
  await expect(momentary.getByRole('button')).toHaveCount(16)
  await expect(page.getByRole('region', { name: 'Tap key, hold layer' }).getByRole('button')).toHaveCount(16)
  await momentary.getByRole('button', { name: '7 MO(7)' }).click()
  await expect(page.getByLabel('QMK keycode')).toHaveValue('MO(7)')
  await page.locator('.palette').screenshot({ path: testInfo.outputPath('grouped-layers.png') })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Modifiers', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Mod-tap' }).getByRole('button', { name: 'Right Ctrl RCTL_T(kc)' })).toBeVisible()
  await page.locator('.palette').screenshot({ path: testInfo.outputPath('grouped-modifiers-mobile.png') })
  await page.getByRole('button', { name: 'Mouse', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Pointer acceleration' }).getByRole('button', { name: /KC_ACL0/ })).toBeVisible()
  await page.getByRole('button', { name: 'Media', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Playback and volume' }).getByRole('button', { name: /KC_MSEL/ })).toBeVisible()
  await page.getByRole('textbox', { name: 'Search keycodes' }).fill('wheel up')
  await page.getByRole('region', { name: 'Wheel', exact: true }).getByRole('button', { name: /KC_WH_U/ }).click()
  await expect(page.getByLabel('QMK keycode')).toHaveValue('KC_WH_U')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('waiting screen and connected workspace fit a narrow screen', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installKeyboard(page, 'enhanced')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Connect your MIX' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('mix-react-awaiting.png') })
  await page.getByRole('button', { name: 'Connect keyboard' }).click()
  await expect(page.getByRole('button', { name: 'Apply assignment' })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('mix-react-mobile.png'), fullPage: true })
  await page.screenshot({ path: testInfo.outputPath('pwa-keymap-narrow.png') })
  await page.getByRole('button', { name: 'Trackpad', exact: true }).click()
  await page.getByRole('tab', { name: 'Scrolling', exact: true }).click()
  await page.getByLabel('Scroll zone', { exact: true }).selectOption({ label: 'Left edge' })
  await expect(page.getByText('Left scroll edge')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('mix-react-trackpad-mobile.png'), fullPage: true })
  await page.getByRole('button', { name: 'Advanced', exact: true }).click()
  await page.getByRole('button', { name: 'Tap dance', exact: true }).click()
  const slots = page.getByRole('complementary', { name: 'Tap dance slots' })
  await slots.getByRole('button', { name: 'TD11' }).click()
  await expect(page.getByRole('heading', { name: 'Tap dance 11' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('mix-react-tapdance-mobile.png'), fullPage: true })
})
