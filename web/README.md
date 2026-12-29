# rgo-app in the browser

One browser tab runs the same Blood `State`, `draw` and `on` as the Mac app. The HTTP process owns one existing vault. The files on disk are authoritative. Use a single private origin per vault. Anyone who can reach the service can read and change the visible files. Keep it behind the private network and TLS, including the preview renderer.

## Build and run locally

Run from the repository root on the Mac. Use Blood 0.0.26 and a matching source checkout for the UI bindings. The scripts use Bash, GNU sed, rsync, Python 3 and macOS sips. Set `BLOOD_CC` and `BLOOD_WASM_LD` for alternative unwrapped Clang and wasm-ld paths. The defaults use the local Nix LLVM 21 tools.

```sh
export PATH=/nix/store/lcf1zmi4wp6449si2lrm458qy8gffwma-blood-0.0.26/bin:$PATH
export BLOOD_SRC="$HOME/.cache/tinta/blood-src"
timeout 600 web/build
timeout 600 web/server/build native
timeout 600 web/server/build linux
```

`web/build` uses committed app and library code at HEAD plus the current web sources. Like `tools/pkg`, it stages its own workspace, lock and compiler cache under `build/web`. It omits AppKit and WKWebView, switches the picture loader, and adapts Blood's `ui.web.Surface` to measure through WindowHost and draw field text into the same canvas. `stage.py` imports the frame reader and painter from Blood, loads the bundled Geist Serif face and prepares a gzip copy of the Wasm. The Linux target produces a static x86-64 musl executable. On macOS it selects the Nix musl and GCC outputs. To override them set `BLOOD_MUSL_SYSROOT`, `RGO_GCC_DIR` (the directory with crtbeginT.o), `RGO_CLANG` and `RGO_LLD_BIN`.

Use a fresh disposable vault. This example starts a detached process with a 10-minute limit. Open [the local app](http://127.0.0.1:8787/) and close the tab before switching vaults. To stop earlier run `kill "$pid"`.

```sh
work=$(timeout 120 mktemp -d)
timeout 120 mkdir -p "$work/vault/notes"
printf 'Example note\n' >"$work/vault/notes/Example.md"
RGO_VAULT="$work/vault" nohup timeout 600 build/web/server >"$work/server.log" 2>&1 </dev/null &
pid=$!
```

Set `NODE_PATH` to a directory containing Playwright if needed. With Chromium installed, `timeout 600 node web/test.cjs` creates a synthetic vault, runs the server on loopback and closes both the server and browser. It exercises request guards, stale versions, both directions of editing, the conflict bar, offline reload, clipboard pictures and two offline tabs.

## Configuration

| Environment | Default | Meaning |
| --- | --- | --- |
| `RGO_VAULT` | required | Existing writable folder. The service user needs to create sibling files and directories. |
| `RGO_STATIC` | `build/web/static` | The entire built static directory, including both Wasm files. |
| `RGO_PORT` | `8787` | Unprivileged listener port. |
| `RGO_BIND` | `127.0.0.1` | Only `0.0.0.0` enables other interfaces. |
| `RGO_ORIGIN` | `http://127.0.0.1:$RGO_PORT` | Exact public origin without a trailing slash. Preserve Host and Origin at the proxy. |
| `RGO_PREVIEW` | disabled | Fixed private HTTP rendering endpoint for site drafts. Use an IP address if there is no resolver in the image. |

The proxy must allow a 20-second long poll and a request body up to 4 MiB. Disable body logging. Keep `/api/` and `/frame/` out of intermediary caches. Mount the vault read-write, keep binaries and static assets read-only, and use an unprivileged user with access to the mount. A minimal image built from the repository root can use the following Dockerfile.

```dockerfile
FROM scratch
COPY build/web/server-linux-amd64 /rgo
COPY build/web/static /static
ENV RGO_STATIC=/static RGO_VAULT=/vault RGO_BIND=0.0.0.0 RGO_PORT=8787 RGO_ORIGIN=https://app.rgo.pt
USER 1000:1000
EXPOSE 8787
ENTRYPOINT ["/rgo"]
```

## Editing and sync

- The first open reads a bundle of visible text and picture metadata. The browser reopens from IndexedDB, replays its unsent journal, and fills Blood's in-memory filesystem. Keep this origin on a trusted device. Clearing site data removes offline copies and unsent edits.
- A save records the latest text in localStorage before returning to the editor. Each tab owns a journal with Web Locks. Requests retry on reconnect. A stale note opens the app's conflict bar. A refused operation leaves changes on the device and offers a JSON download and retry. If the browser runs out of storage, keep the page open and free space before saving again.
- The server checks Host and any Origin, requires the exact Origin and `X-Rgo: 1` on API POSTs and never opts into CORS. `/api/bundle` returns the snapshot and `X-Cursor`. `/api/changes` takes the cursor and returns one event with the paths that changed, or an empty list after 20 seconds. An unknown cursor requests a rescan. The browser refreshes the snapshot and sends differences to the app.
- `/api/file` accepts one picture read, picture upload, text write, create, rename or move to trash. All writes use `lib/vault`. Replacing, moving and trashing require the previous content version. Folder operations and permanent deletion are unavailable. A rename and its link edits are individual guarded saves. Hidden components and symlinks are excluded.
- Supported text extensions are md, canvas, json, base, planner and txt. Limits are 2 MiB per text file or upload, 16 MiB per bundle or picture read. Pictures load on demand and are unavailable on a fresh offline open. Import PNG, JPEG or WebP.
- `/?file=site/posts/example.md` and `/?new=posts` open the app's site editor. `/api/preview` sends the draft to the configured endpoint with an eight-second timeout. The returned document gets a single-use URL valid for 30 seconds. A separate sandbox policy restricts the frame to site assets and data URLs. Publishing follows the same file operations as the Mac app.

## Phone and keyboard

Install from the browser on HTTPS or loopback. The service worker caches the shell and fonts. Close all windows to activate a waiting update. Safe-area insets, keyboard height and touch capability go into `State.mobile`. The host sends pointer IDs, positions in CSS pixels and monotonic milliseconds to `app.touch`. Kinds 1 through 5 mean down, move, up, cancel and long press. Consumed gestures belong to the app. Other vertical drags scroll with momentum. A long press in text starts selection by dragging and offers copy and paste.

Cmd+P opens notes, Cmd+Shift+P opens the command palette and Cmd+R renames. Ctrl also works. The browser or OS may reserve Cmd+N, Cmd+T, Cmd+W, print or reload even in a standalone window. Use the command palette or tab buttons when a key never reaches the page. A native input receives composition, paste and dictation. The canvas uses its own selection and caret.
