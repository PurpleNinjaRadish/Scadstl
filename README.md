# SCAD to STL (Android)

Type or open OpenSCAD code on your phone, tap **Render**, preview the model, and
**Save STL**. Or open an STL, 3MF, STEP, IGES or ZIP, or grab one from the big model sites
with **Models**. Then, for a Bambu Lab P1P or P1S, **Print** slices the model on the phone and
either saves the print file or sends it to the printer over Wi-Fi.

Rendering and slicing run on the device. Network traffic goes to your printer and to the
model sites you open in **Models**.

## STEP and IGES (CAD) files

**Open** (or "Open with" from a file manager) also takes `.step`/`.stp` and `.iges`/`.igs`
files from CAD programs such as Fusion, Onshape, SolidWorks or FreeCAD. They are meshed on
the phone by OpenCascade (`assets/www/step/`, via occt-import-js) with at most 0.02 mm of
deviation from the true curved surfaces, converted to millimetres, and assemblies keep each
part's position. The result behaves like an opened STL: preview, **Save STL** or **Print**.

## Models: browsing Printables, MakerWorld, Thingiverse, Cults3D, Thangs, MyMiniFactory

**Models** opens those sites inside the app. Pick the site and **Free only**, **All** or
**Paid only** at the top; the filter hides result cards that show (or lack) a price or a
paid-only badge, and Cults3D also gets its own free-only search. Downloading a model there
(the STL / 3MF / ZIP link, Thingiverse's "Download all files", or an "Open in PrusaSlicer /
OrcaSlicer / Cura" button) brings it straight back to the preview. ZIPs open their largest
STL or 3MF; 3MF projects from Bambu Studio and OrcaSlicer keep their parts' positions.
Sites that need you to sign in for downloads keep you signed in between visits. A site may
show a "checking your browser" page first; complete it once and carry on.

## Scale and imported profiles

In the slice screen, **Scale %** resizes the model before slicing (it must still fit the
256 mm bed). **Profile: Import** reads a profile from another slicer and fills in layer
height, infill, walls, temperatures, supports and brim:

- Cura: `.curaprofile` or `.inst.cfg`. Its other settings are passed to the slicing engine
  as well, except machine, placement and start/end G-code settings.
- PrusaSlicer / SuperSlicer: an exported `.ini` config or config bundle.
- OrcaSlicer / Bambu Studio: a process or filament preset `.json`.

The import lists the settings it could not use. **Clear** goes back to the app's own settings.

## AMS

With the printer's IP and access code filled in, **Read AMS** shows each slot's filament
type, colour and remaining amount. Tapping a slot prints from it (and switches the filament
setting to PLA or PETG when the slot holds one of those). **Load selected slot** and
**Unload filament** ask the printer to change filament; the printer heats the nozzle to the
temperature in the slice settings. Like starting prints, this needs LAN-only mode with
Developer Mode on.

## Using it

1. Write or open a `.scad` file (the app also appears under "Open with" for `.scad` files).
2. **Render**, check the preview, optionally **Save STL**.
3. **Print** opens the slice screen. Pick printer, filament, plate, layer height, infill,
   walls, supports and brim, then **Slice**.
4. Either:
   - **Save G-code** / **Save 3MF** and copy the file to the printer's microSD card, or
   - **Send to printer** (see below).

### Sending to the printer

Bambu firmware only lets third-party apps start prints when the printer is in
**LAN-only mode** with **Developer Mode** switched on (printer screen: Settings, then
WLAN / Network). While that is on, Bambu Handy and the cloud do not work with that printer.

In the app enter the printer's IP address and access code (both shown on the printer's
network screen), or tap **Find printer**. **Test connection** checks the address and code
without printing. The serial number is read from the printer if you leave it empty.

"Send as" chooses between a Bambu project (`.gcode.3mf`, started with the same command
Bambu Studio uses) and plain G-code. "After upload" lets you only put the file on the SD
card and start it from the printer's screen.

### Sending through a PC with Bambu Connect

This route leaves the printer in its normal mode. A small helper on a Windows PC receives
the sliced file from the phone, opens it in Bambu Connect and, with "Press Print
automatically" ticked, presses Print and then Send there for you.

1. On the PC, install Bambu Connect and sign in, and install Python 3.
2. Download `scad2stl-pc-helper.zip` from this repository's "Latest build" release, unzip
   it, and double-click `start-helper.bat` (it installs `pywinauto` the first time). Allow
   Python on private networks if Windows asks.
3. The helper window shows a PC address and a pairing code. Enter both under
   "Send via PC" in the app, tap **Test PC**, then **Send to PC** after slicing.

Automatic printing drives Bambu Connect's window the way a person would, so the PC must be
on and unlocked, and Bambu Connect's own choice of printer, plate type and AMS slot is used.
Close Bambu Connect before the first automatic send so the helper can start it with
accessibility switched on (needed to see its buttons). If a step fails, the helper saves the
window's layout to `bambu_connect_ui.txt` and you finish on the PC; that file shows which
button names to adjust in `bc_autoclick.py`.

Files are kept in `Documents\Scad2Stl` on the PC. The helper only accepts uploads that
carry the pairing code, and it speaks plain HTTP, so use it on your home network only.

The `.gcode.3mf` layout follows [bambox](https://github.com/estampo/bambox), whose authors
worked out what Bambu Connect accepts (it silently ignores files that do not match).

### Before the first print

The printer side has been tested against a simulated printer only, not real hardware.
Start with a small model, stay next to the printer, and be ready to press stop. If the
upload works but the print does not start, try the other "Send as" option, or start the
uploaded file from the printer's screen.

## How it works

- `app/src/main/assets/www/` is the UI: editor, WebGL preview, log, and the slice screen.
- `worker.js` runs OpenSCAD compiled to WebAssembly (`openscad.js`, from the
  `openscad-wasm-prebuilt` npm package) and exports binary STL.
- `slicer/` holds CuraEngine compiled to WebAssembly (from the `cura-wasm` npm package)
  and `slice-core.js`, which centres the model on the 256 mm bed, runs the engine with
  explicit settings, and wraps the result in Bambu's own P1 start and end G-code
  (`slicer/bambu/`, taken unmodified from Bambu Studio's printer profiles).
- `MainActivity.java` is a WebView shell: file pickers, "Open with", and a bridge to
  `BambuLink.java`, which uploads over implicit FTPS (port 990) and sends the start command
  over MQTT/TLS (port 8883) as user `bblp` with the access code. The printer's certificate
  is signed by Bambu's private CA, so it is not verified.
- Liberation fonts are bundled so `text()` works.

## Getting an APK

Every push to `main` builds the app with GitHub Actions and publishes `scad2stl.apk` under
Releases, "Latest build". Open that file on the phone to install it. Builds are
debug-signed with a new key each time, so uninstall the old app before installing a newer
build.

With Android Studio: open this folder and press Run. Command line: `./gradlew assembleDebug`
(JDK 17 and the Android SDK).

## Limits

- OpenSCAD here uses the CGAL backend (no Manifold), so heavy boolean work is slow on a
  phone. Single file only: `include`/`use` and libraries such as MCAD or BOSL2 are not
  bundled.
- The slicer is CuraEngine, not Bambu Studio: one object, one filament, 0.4 mm nozzle,
  generic PLA or PETG, and conservative speeds. No multi-colour, no tree supports, and
  print quality will not match a tuned Bambu Studio profile.
- Time and filament figures are estimates.
- Requires Android 8.0 or newer.

## Licences

The app bundles OpenSCAD (GPL-2.0-or-later), CuraEngine (AGPL-3.0-or-later, via cura-wasm)
and G-code templates from Bambu Studio (AGPL-3.0), so distribute it under the AGPL-3.0.
The P1S settings profile in `slicer/bambu/` comes from bambox (MIT).
Cura's printer definitions are LGPL-3.0-or-later. The STEP/IGES reader is OpenCascade via
occt-import-js (both LGPL-2.1). Liberation fonts are under the SIL Open
Font License 1.1.
