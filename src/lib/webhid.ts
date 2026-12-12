// SPDX-License-Identifier: GPL-2.0-or-later
/// <reference types="w3c-web-hid" />

export const MIX_VENDOR_ID = 0xfeed
export const MIX_PRODUCT_ID = 0x1213
export const REPORT_SIZE = 32

const RAW_USAGE_PAGE = 0xff60
const RAW_USAGE = 0x61
const REPORT_DEADLINE_MS = 1_500

export interface ReportTransport {
  exchange(payload: Uint8Array): Promise<Uint8Array>
  close(): Promise<void>
}

class WebHidTransport implements ReportTransport {
  readonly #hid: HID
  readonly #device: HIDDevice
  readonly #onDisconnect: () => void
  #closed = false
  #pending: {
    receive: (report: Uint8Array) => void
    fail: (reason: Error) => void
  } | null = null

  constructor(hid: HID, device: HIDDevice, onDisconnect: () => void) {
    this.#hid = hid
    this.#device = device
    this.#onDisconnect = onDisconnect
    hid.addEventListener("disconnect", this.#handleDisconnect)
    device.addEventListener("inputreport", this.#handleReport)
  }

  #handleReport = (event: HIDInputReportEvent) => {
    if (event.reportId !== 0 || !this.#pending) return
    const { byteLength, byteOffset, buffer } = event.data
    if (byteLength !== REPORT_SIZE) {
      this.#pending.fail(new Error("MIX returned an invalid WebHID report. Reconnect and try again."))
      return
    }
    this.#pending.receive(new Uint8Array(buffer, byteOffset, byteLength).slice())
  }

  #handleDisconnect = (event: HIDConnectionEvent) => {
    if (event.device !== this.#device) return
    void this.close()
    this.#onDisconnect()
  }

  async exchange(payload: Uint8Array): Promise<Uint8Array> {
    if (this.#closed || !this.#device.opened) {
      throw new Error("The keyboard is disconnected. Reconnect to continue.")
    }
    if (this.#pending) throw new Error("Another WebHID command is still running.")
    if (!payload.length || payload.length > REPORT_SIZE) throw new RangeError("Invalid WebHID command length.")

    const report = new Uint8Array(REPORT_SIZE)
    report.set(payload)

    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<Uint8Array>((resolve, reject) => {
        let response: Uint8Array | undefined
        let sent = false
        this.#pending = {
          receive: (received) => {
            response = received
            if (sent) resolve(received)
          },
          fail: reject,
        }
        timer = setTimeout(
          () => reject(new Error("The MIX stopped responding. Unplug and reconnect it before writing again.")),
          REPORT_DEADLINE_MS,
        )
        this.#device.sendReport(0, report).then(() => {
          sent = true
          if (response) resolve(response)
        }, reject)
      })
    } catch (error) {
      if (!this.#closed) {
        void this.close()
        this.#onDisconnect()
      }
      throw error
    } finally {
      clearTimeout(timer)
      this.#pending = null
    }
  }

  async close() {
    if (this.#closed) return
    this.#closed = true
    this.#hid.removeEventListener("disconnect", this.#handleDisconnect)
    this.#device.removeEventListener("inputreport", this.#handleReport)
    this.#pending?.fail(new Error("The keyboard disconnected during the command."))
    await this.#device.close().catch(() => undefined)
  }
}

export async function openMixTransport(onDisconnect: () => void): Promise<ReportTransport | null> {
  const hid = globalThis.navigator?.hid
  if (!hid) {
    throw new Error("WebHID is unavailable. Open this page in a supported Chromium browser over HTTPS or localhost.")
  }
  const filters = [{
    vendorId: MIX_VENDOR_ID,
    productId: MIX_PRODUCT_ID,
    usagePage: RAW_USAGE_PAGE,
    usage: RAW_USAGE,
  }]
  const devices = await hid.requestDevice({ filters }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === "NotFoundError") return []
    throw error
  })
  if (!devices.length) return null
  const device = devices.find(item =>
    item.vendorId === MIX_VENDOR_ID && item.productId === MIX_PRODUCT_ID &&
    item.collections.some(collection => collection.usagePage === RAW_USAGE_PAGE && collection.usage === RAW_USAGE),
  )
  if (!device) throw new Error("The selected device does not expose the MIX Vial interface.")
  await device.open()
  return new WebHidTransport(hid, device, onDisconnect)
}
