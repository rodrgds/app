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
