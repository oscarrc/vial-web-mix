# MIX Configurator

MIX Configurator is a browser-based Vial editor for the wired MIX split
keyboard. It connects over WebHID to edit your keymap, configure the trackpad,
and test input. The MIX keyboard was designed by [cubekb studio](https://cubekb.com/).

**[Open MIX Configurator](https://mix.oscarrc.me/)**

Open the app in a Chromium browser with WebHID support. Plug in your MIX over
USB, choose **Connect keyboard**, and select it in the device picker. Everyday
key and roller assignments can be saved while locked. Protected actions and
settings require the keyboard's physical Vial unlock combination.

## Install and use offline

Open the app once while online. Choose **Install app** when your browser offers
it. You can reopen the cached app or launch it from your desktop offline. The
keyboard still connects over USB, and configuration uses the same WebHID
permissions as it does online.

## Features

### Keymap

Edit all 16 layers and both rotary encoders. Pick keys from a full-size QWERTY
layout, build tap-and-hold or modifier combinations, or enter QMK expressions
directly. Save and restore layouts as Vial `.vil` files.

![Keymap editor showing both halves of the MIX and an End key that holds right Ctrl](docs/screenshots/keymap.png)

### Trackpad

Adjust pointer speed, clicking and scrolling zones, and Automatic Mouse Layer
settings. Preview the zones before saving. The Trackpad editor requires
[MIX Enhanced firmware](https://github.com/oscarrc/qmk-vial-mix-enhanced).

![Trackpad settings with a scroll ring and a highlighted right-click zone](docs/screenshots/trackpad.png)

### Hardware tester

Check key presses, roller output, and trackpad movement, clicks, and scrolling
on the MIX layout. MIX Enhanced firmware adds live touch and gesture status.

![MIX tester highlighting a pressed key and touch detected on the trackpad](docs/screenshots/tester.png)

### Advanced editors

Configure macros, tap dance, combos, key overrides, alternate repeat, and QMK
settings that your firmware supports.

![Tabbed QMK settings with the Tap-Hold group selected](docs/screenshots/qmk-settings.png)

The screenshots show a simulated MIX connection.

## Development

Use Node.js 24, the pnpm version in `package.json`, and a Chromium browser with WebHID support.

```sh
pnpm install --frozen-lockfile
pnpm run dev
```

Open the localhost URL printed by Vite. To verify the standalone app, run:

```sh
pnpm run lint
pnpm test
pnpm exec playwright install chromium
pnpm run test:browser
```

The browser suite uses simulated keyboards and saves screenshots under
`artifacts/playwright/`. To also run the compiled firmware protocol test, set
`MIX_WORKSPACE_ROOT` to a MIX workspace with the pinned firmware checkout.

The keycode catalog and board layout are generated from the MIX firmware and
Vial GUI. To regenerate them, pass the path to the MIX workspace and run the
script with that workspace's Python environment. For a checkout inside its
`configurator/` directory, use:

```sh
../../.venv/bin/python scripts/generate-mix-data.py ../..
```

## Deployment

The [Pages workflow](.github/workflows/pages.yml) builds the app from `main`
and publishes `dist/` to GitHub Pages. Enable GitHub Actions as the publishing
source in **Settings → Pages**. Set `mix.oscarrc.me` as the custom domain and
point the `mix` CNAME at `oscarrc.github.io`.

## Credits

The configurator uses the Vial protocol and keycode definitions. The original
projects are [Vial GUI](https://github.com/vial-kb/vial-gui) and
[Vial-QMK](https://github.com/vial-kb/vial-qmk). See [COPYING](COPYING) for licensing.
