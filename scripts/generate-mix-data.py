#!/usr/bin/env python3
"""Regenerate the MIX board geometry and QMK keycodes from pinned workspace sources."""
import argparse
import json
import math
import re
import sys
from pathlib import Path
from types import SimpleNamespace

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("workspace", type=Path, help="MIX workspace with pinned Vial GUI and firmware clones")
args = parser.parse_args()
root = args.workspace.resolve()
sys.path.insert(0, str(root / "configurator/vial-gui/src/main/python"))
from keycodes import keycodes as qmk
from keycodes.keycodes_v6 import keycodes_v6
from kle_serial import Serial
from any_keycode import functions

target = Path(__file__).resolve().parents[1] / "src/data"
target.mkdir(parents=True, exist_ok=True)
board_path = root / "firmware/vial-qmk/keyboards/cube_studio/mix"
definition = json.loads((board_path / "keymaps/vial/vial.json").read_text())

qmk.recreate_keyboard_keycodes(SimpleNamespace(
    vial_protocol=6, layers=16, macro_count=16, tap_dance_count=32,
    custom_keycodes=definition.get("customKeycodes"), midi=None, supported_features=set(),
))
groups = {
    "Basic": qmk.KEYCODES_SPECIAL + qmk.KEYCODES_BASIC + qmk.KEYCODES_SHIFTED + qmk.KEYCODES_ISO,
    "Modifiers": qmk.KEYCODES_MODIFIERS,
    "Layers": qmk.KEYCODES_LAYERS,
    "Media": qmk.KEYCODES_MEDIA,
    "Actions": qmk.KEYCODES_QUANTUM + qmk.KEYCODES_BOOT,
    "Macros": qmk.KEYCODES_MACRO + qmk.KEYCODES_TAP_DANCE,
    "MIX": qmk.KEYCODES_USER,
}
entries = []
names = {key: value for key, value in keycodes_v6.kc.items() if isinstance(value, int)}
for group, keycodes in groups.items():
    for key in keycodes:
        raw = qmk.Keycode.deserialize(key.qmk_id, True)
        names.update((alias, raw) for alias in key.alias)
        if key.qmk_id.startswith(("AU_", "CLICKY_", "MU_", "HPT_")):
            continue
        category = "Mouse" if key.qmk_id.startswith(("KC_MS_", "KC_BTN", "KC_WH_", "KC_ACL", "QK_MOUSE")) else group
        entries.append(dict(code=raw, id=key.qmk_id, label=key.label.replace("\n", " "),
                            group=category, description=key.tooltip or "", masked=key.masked,
                            feature=key.requires_feature))

unary = {}
for name, func in functions.items():
    if name not in ("LT", "LM", "MT"):
        # These one-argument functions combine their base with either a keycode or layer index.
        unary[name] = func(0)

def write(name, value):
    (target / name).write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n")

write("keycodes.json", dict(keys=entries, names=names, unary=unary))

physical_keys = []
for key in Serial().deserialize(definition["layouts"]["keymap"]).keys:
    if key.labels[4] == "e" or key.decal:
        continue
    row, col = map(int, key.labels[0].split(","))
    rotation = math.radians(key.rotation_angle)
    dx = key.x + key.width / 2 - key.rotation_x
    dy = key.y + key.height / 2 - key.rotation_y
    x = key.rotation_x + dx * math.cos(rotation) - dy * math.sin(rotation)
    y = key.rotation_y + dx * math.sin(rotation) + dy * math.cos(rotation)
    physical_keys.append(dict(row=row, column=col, x=round(x, 3), y=round(y, 3),
                              width=key.width, height=key.height, angle=key.rotation_angle))

board = json.loads((board_path / "keyboard.json").read_text())
matrix = [position["matrix"] for position in board["layouts"]["LAYOUT"]["layout"]]
source = (board_path / "keymaps/vial/keymap.c").read_text()
layers = []
for layout in source.split("const uint16_t PROGMEM keymaps", 1)[1].split("};", 1)[0].split("= LAYOUT(")[1:]:
    keys = re.split(r",\s*(?![^()]*\))", layout.rsplit(")", 1)[0].strip())
    assert len(keys) == len(matrix)
    values = [0] * 60
    for (row, column), key in zip(matrix, keys, strict=True):
        key = key.strip().replace("EE_CLR", "QK_CLEAR_EEPROM").replace("_______", "KC_TRNS").replace("_FN", "1").replace("_SYM", "2").replace("_BT", "3")
        values[row * 6 + column] = qmk.Keycode.deserialize(key, True)
    layers.append(values)
assert len(layers) == 4 and len(physical_keys) == 60
while len(layers) < 16:
    layers.append([0] * 60)

encoders = []
for line in source.split("const uint16_t PROGMEM encoder_map", 1)[1].split("};", 1)[0].splitlines():
    pairs = re.findall(r"ENCODER_CCW_CW\((\w+),\s*(\w+)\)", line)
    if pairs:
        encoders.append([[qmk.Keycode.deserialize(ccw, True), qmk.Keycode.deserialize(cw, True)] for ccw, cw in pairs])
assert len(encoders) == 4
while len(encoders) < 16:
    encoders.append([[0, 0], [0, 0]])

write("mix-layout.json", dict(keys=physical_keys, layers=layers, encoders=encoders))
