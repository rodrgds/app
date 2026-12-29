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
