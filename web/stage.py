"""Stage the Blood 0.0.26 web bindings, with a host import object and image plane."""
import gzip
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys

here = Path(__file__).parent
out = here.parent / "build/web/static"
js = Path(sys.argv[1]) / "pkg/ui/web/js"


def replace(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f"Unexpected Blood browser bindings near {old!r}")
    return source.replace(old, new)


for name in ["abi.js", "trap.js"]:
    shutil.copyfile(js / name, out / name)

window = replace((js / "window.js").read_text(), 'width, height, reduced) {', 'width, height, reduced, host) {')
window = replace(window, 'WebAssembly.instantiate(bytes, {})', 'WebAssembly.instantiate(bytes, { env: host.env })')
window = replace(window, "if (WebAssembly.Module.imports(module).length) throw Error('Unexpected imports')", 'host.memory = e.memory')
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
render = render[:start] + """    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, w, h)
    for (const overlay of [false, true]) {
      const runs = scanRuns(frame.runs, overlay)
      composite2dLayer(ctx, overlay, runs, bucketRunsByBand(frame.runs, overlay, runs))
      targets.images(ctx, frame, overlay)
    }
  }
""" + render[end:]
(out / "render.js").write_text(render + "\nexport {clip, readClipSlot}\n")

shutil.copyfile(here.parent / "assets/fonts/GeistSerif-Regular.ttf", out / "serif.ttf")
for name, size in [("icon", 512), ("maskable", 512), ("apple-touch-icon", 180), ("icon-192", 192)]:
    subprocess.run(["sips", "-s", "format", "png", "-z", str(size), str(size),
                    here.parent / "assets/icon.icns", "--out", out / f"{name}.png"],
                   stdout=subprocess.DEVNULL, check=True)
for path in (here / "static").iterdir():
    if path.is_file():
        shutil.copyfile(path, out / path.name)
wasm = (out / "app.wasm").read_bytes()
(out / "app.wasm.gz").write_bytes(gzip.compress(wasm, compresslevel=9, mtime=0))
worker = out / "sw.js"
if worker.exists():
    digest = hashlib.sha256()
    for path in sorted(out.iterdir()):
        if path.is_file() and path.suffix != ".gz":
            digest.update(path.read_bytes())
    worker.write_text(worker.read_text().replace("BUILD_ID", digest.hexdigest()[:16]))
