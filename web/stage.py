"""Stage the Blood 0.0.26 web bindings, with a host import object and image plane."""
import gzip
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

here = Path(__file__).parent
out = Path(os.environ.get("RGO_WEB_OUT", here.parent / "build/web")) / "static"
js = Path(sys.argv[1]) / "pkg/ui/web/js"


def replace(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f"Unexpected Blood browser bindings near {old!r}")
    return source.replace(old, new)


for name in ["abi.js", "trap.js"]:
    shutil.copyfile(js / name, out / name)

window = replace((js / "window.js").read_text(), 'width, height, reduced) {', 'width, height, reduced, host) {')
window = replace(window, 'const { module, instance: { exports: e } } = await WebAssembly.instantiate(bytes, {})',
                 'const { exports: e } = await WebAssembly.instantiate(bytes, { env: host.env })')
window = replace(window, "if (WebAssembly.Module.imports(module).length) throw Error('Unexpected imports')", 'host.memory = e.memory')
# The app draws its own controls. Only the focused one matters, for the caret and the keyboard.
window = replace(window, 'pull(planes.controls, wantCtrl)', 'focus ? pull(planes.controls, wantCtrl) : 0')
window = replace(window, 'pull(planes.names, wantNames)', '0')
window = replace(window, 'pull(planes.surfaces, wantSurf)', '0')
window = replace(window, 'readControls(buffer, nctrl, nnames)', 'readControls(buffer, nctrl, focus)')
start = window.index("  function readControls(")
window = window[:start] + """  function readControls(buffer, count, focus) {
    const d = new DataView(buffer)
    for (let i = 0; i < count; i++) {
      const p = planes.controls.ptr + i * STRIDE.control
      if (d.getBigUint64(p + A11Y.id, true) !== focus) continue
      const flags = d.getUint8(p + A11Y.flags)
      return [{ id: focus, role: d.getUint8(p + A11Y.role), flags, overlay: !!(flags & CTRL_OVERLAY),
        rect: new Float32Array(buffer, p + A11Y.x, 4).slice() }]
    }
    return []
  }

""" + window[window.index("  function readSurfaces(", start):]
window = replace(window, '  if (!handle) throw', '  host.exports = e; host.handle = handle\n  if (!handle) throw')
(out / "window.js").write_text(window)

render = (js / "render.js").read_text()
render = replace(render, "const FACES = {", """export const FACES = {
  16: '400 {s}px Geist,serif',
  17: 'bold {s}px "IBM Plex Serif",Geist,serif',
  18: 'italic {s}px "IBM Plex Serif",Geist,serif',
  19: '400 {s}px Menlo,monospace',""")
# Use the upstream 2D compositor for both layers. The sample's WebGPU path
# omits image textures and would need a second copy of every decoded picture.
start = render.index("  if (typeof navigator", render.index("export async function renderer"))
end = render.index("  const ctx = canvas.getContext('2d')", start)
render = render[:start] + "  const canvas = back\n" + render[end:]
start = render.index("    const drawShapes2dLayer = ", start)
end = render.index("  return ['Canvas 2D', draw,", start)
render = render[:start] + """    unclip(ctx)
    fillNow = strokeNow = fontNow = alignNow = ''
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.textBaseline = 'middle'
    for (const overlay of [false, true]) {
      const runs = scanRuns(frame.runs, overlay)
      composite2dLayer(ctx, overlay, runs, bucketRunsByBand(frame.runs, overlay, runs), targets.images(frame, overlay))
    }
  }
""" + render[end:]
# Pictures have a place in the stack like everything else: over the shapes of their band, under its text.
render = replace(render, "wantOverlay, runsInfo = null, runBuckets = null) => {", "wantOverlay, runsInfo = null, runBuckets = null, pictures = null) => {")
render = replace(render, "if (!qTotal && !sTotal && !hasRuns) return", "if (!qTotal && !sTotal && !hasRuns && !pictures) return")
render = replace(render, "if (!sTotal && !hasRuns) {", "if (!sTotal && !hasRuns && !pictures) {")
render = replace(render, "if (!qTotal && !hasRuns) {", "if (!qTotal && !hasRuns && !pictures) {")
render = replace(render, "hasRuns ? runsInfo.maxBand : 0)\n      for (let b", "hasRuns ? runsInfo.maxBand : 0, pictures ? pictures.length - 1 : 0)\n      for (let b")
render = replace(render, "        const sn = bandCount(sCounts, sTotal, b)\n", "        if (pictures?.[b]) { unclip(target); for (const paint of pictures[b]) paint(target) }\n        const sn = bandCount(sCounts, sTotal, b)\n")
# The WebGPU half is never reached.
render = render[:render.index("// Identical shader, uniforms,")]


def function(source, name):
    """Where a top-level function begins and ends, or None."""
    found = re.search(rf"^(export )?function {name}\(", source, re.M)
    return found and (found.start(), source.index("\n}\n", found.start()) + 3)


# painter.js replaces whole functions and brings the few helpers they share.
painter = (here / "painter.js").read_text()
for name in re.findall(r"^(?:export )?function (\w+)\(", painter, re.M):
    if old := function(render, name):
        new = function(painter, name)
        render = render[:old[0]] + painter[new[0]:new[1]] + render[old[1]:]
        painter = painter[:new[0]] + painter[new[1]:]
# Upstream leaves the caret and selection of a field to a DOM input over it. Ours are on the canvas.
render = replace(render, """  if (field && (flags & QUAD_FIELD_MARK) !== 0 && quadOverlay === !!field.overlay) {
    return true
  }
""", "")
render = replace(render, """  ink.setTransform(scale, 0, 0, scale, 0, 0)
  ink.textBaseline = 'middle'
  for (const r of list) paintRun(ink, r, scale)""", "  for (const r of list) paintRun(ink, r, scale)")
# Strokes keep Blood's geometry. Only the state around them changes.
render = replace(render, """    ctx.save()
    try {
      reset2dPaintState(ctx)
      if (clipIx !== NO_CLIP) {
        const c = readClipSlot(frame.clips, fbClipCount, clipIx)
        clip(ctx, c.rect, c.radii)
      }
""", """    const c = clipIx === NO_CLIP ? null : readClipSlot(frame.clips, fbClipCount, clipIx)
    const reach = isArc ? x1 + hw : hw, bent = kind === STROKE_KIND.bezier
    const x2 = isArc ? x0 : x1, y2 = isArc ? y0 : y1, x3 = bent ? cx : x0, y3 = bent ? cy : y0
    if (c && !within(ctx, Math.min(x0, x2, x3) - reach, Math.min(y0, y2, y3) - reach, Math.max(x0, x2, x3) + reach,
      Math.max(y0, y2, y3) + reach, c.rect[0], c.rect[1], c.rect[2], c.rect[3], c.radii)) return
    if (!c) unclip(ctx)
    try {
""")
start = render.index("function createStrokePainter(")
end = render.index("\n}\n", start)
strokes = render[start:end].replace("ctx.fillStyle = col", "fillWith(ctx, col)")
strokes = replace(strokes, "ctx.strokeStyle = col", "strokeWith(ctx, col)")
strokes = replace(strokes, "ctx.restore()", "if (activeDash) { ctx.setLineDash([]); ctx.lineDashOffset = 0 }")
render = render[:start] + strokes + render[end:]
(out / "render.js").write_text(render + painter + "\nexport {clip, readClipSlot}\n")

shutil.copyfile(here.parent / "assets/fonts/GeistSerif-Regular.ttf", out / "serif.ttf")
for name, size in [("icon", 512), ("maskable", 512), ("apple-touch-icon", 180), ("icon-192", 192)]:
    subprocess.run(["sips", "-s", "format", "png", "-z", str(size), str(size),
                    here.parent / "assets/icon.icns", "--out", out / f"{name}.png"],
                   stdout=subprocess.DEVNULL, check=True)
for path in (here / "static").iterdir():
    if path.is_file():
        shutil.copyfile(path, out / path.name)
worker = out / "sw.js"
if worker.exists():
    digest = hashlib.sha256()
    for path in sorted(out.iterdir()):
        if path.is_file() and path.suffix not in (".gz", ".br"):
            digest.update(path.read_bytes())
    worker.write_text(worker.read_text().replace("BUILD_ID", digest.hexdigest()[:16]))

def brotli(data):
    """Smaller than gzip by a quarter. Without a compressor the server sends the gzip one."""
    try:
        import brotli
        return brotli.compress(data, quality=11)
    except ImportError:
        pass
    for tool in (["brotli"], ["nix", "shell", "nixpkgs#brotli", "-c", "brotli"]):
        if shutil.which(tool[0]):
            made = subprocess.run([*tool, "-q", "11", "-c"], input=data, capture_output=True)
            if made.returncode == 0 and made.stdout:
                return made.stdout


for path in sorted(out.iterdir()):
    if path.suffix not in (".wasm", ".js", ".css", ".html", ".webmanifest", ".json", ".ttf"):
        continue
    small, smaller = Path(f"{path}.gz"), Path(f"{path}.br")
    if smaller.exists() and small.exists() and min(small.stat().st_mtime, smaller.stat().st_mtime) > path.stat().st_mtime:
        continue
    data = path.read_bytes()
    small.write_bytes(gzip.compress(data, compresslevel=9, mtime=0))
    smaller.unlink(missing_ok=True)
    if packed := brotli(data):
        smaller.write_bytes(packed)
