# Measuring the desktop app

Use a release build, an explicit disposable vault and the same window size for both runs.
Wait for indexing and any picture uploads to finish before measuring idle memory.

## Checking leaks on macOS

Run the binary with `BLOOD_RT_NOCACHE=1 MallocStackLogging=1` for `leaks PID`.
Use the normal runtime for timing and footprint measurements.

Blood 0.0.26 caches freed strings in thread-local lists with encoded links. The macOS
leak scanner cannot follow those links. After opening and closing canvas and Markdown
tabs, the same release binary reported 224 allocations (113,184 bytes) with the cache
and zero without it. Explicitly clearing the canvas vectors made no difference.

## Release flags

Keep `tools/bundle` on `--release`. On Apple silicon with Blood 0.0.26,
smaller binaries cost time on the typing benchmark. At revision `3d01f1b`
we rotated the order of the four builds and measured seven runs after warmup,
using the 200 edits in `app.bench` and a repeated global search for `note`
on the fixture. Timings are medians. Sizes exclude instrumentation.

| Flags | Bytes | Time per key | Repeated search |
| --- | ---: | ---: | ---: |
| `--release` | 5,792,213 | 10 µs | 2.57 ms |
| `--opt 3 --lto thin` | 5,862,533 | 11 µs | 2.35 ms |
| `--opt s --lto thin` | 4,576,341 | 11 µs | 2.93 ms |
| `--opt z --lto thin` | 3,905,861 | 23 µs | 2.97 ms |

## Resizing on macOS

Compare the same page at the same size, with the caret idle. Use `vmmap -summary PID`
for the physical footprint and its peak, and `footprint -p PID` to separate
IOSurface and GPU allocations from the heap. Sampling can itself wake the renderer.

With a plain note, requesting 2340 by 1510 points and then the original 1280 by
820 raised the physical footprint from 68 to 91 MiB and back to 69 MiB. The
window manager retiled the window during this test. IOSurface accounted for
33, 51 and 33 MiB respectively. Malloc Small stayed at 18 MiB throughout.
The peak was 158 MiB. Repeating the resize with a smaller size ended at 68 MiB.

Blood's macOS Metal host sizes its CAMetalLayer drawables in backing pixels and
allows up to three. The old and new surfaces can coexist during resize. Continued
redrawing also keeps graphics buffers resident. In the same test with the old
blinking caret, around 49 MiB of graphics allocations stayed dirty while idle.
The app’s heap stayed flat across repeated resizes.
