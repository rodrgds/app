# rgo-app in the browser

One browser tab runs the same Blood `State`, `draw` and `on` as the Mac app. The HTTP process owns one existing vault. The files on disk are authoritative. Use a single private origin per vault. Anyone who can reach the service can read and change the visible files. Keep it behind the private network and TLS, including the preview renderer.

## Build and run locally

Run from the repository root on the Mac. Use Blood 0.0.26 and a matching source checkout for the UI bindings. The scripts use Bash, sed, rsync, Python 3 and macOS sips. Set `BLOOD_CC` and `BLOOD_WASM_LD` for alternative unwrapped Clang and wasm-ld paths. By default they come from Nix (LLVM 21).

```sh
git clone --depth 1 --branch v0.0.26 https://github.com/anomalyco/blood ~/.cache/rgo-app/blood-src
export BLOOD_SRC="$HOME/.cache/rgo-app/blood-src"
timeout 600 web/build
timeout 600 web/server/build native
timeout 600 web/server/build linux
```

`web/build` uses committed app and library code at HEAD plus the current web sources. Like `tools/pkg`, it stages its own workspace, lock and compiler cache under `build/web`. It omits AppKit and WKWebView, switches the picture loader, and adapts Blood's `ui.web.Surface` to measure through WindowHost and draw field text into the same canvas. `stage.py` imports the frame reader and painter from Blood, applies `web/painter.js` to the drawing functions, loads the bundled Geist Serif face and precompresses the Wasm, scripts, styles, HTML, manifest and font. It always writes gzip and adds Brotli when a compressor is available. The Linux target produces a static x86-64 musl executable. On macOS it selects the Nix musl and GCC outputs. To override them set `BLOOD_MUSL_SYSROOT`, `RGO_GCC_DIR` (the directory with crtbeginT.o), `RGO_CLANG` and `RGO_LLD_BIN`.

Use a fresh disposable vault. This example starts a detached process with a 10-minute limit. Open [the local app](http://127.0.0.1:8787/) and close the tab before switching vaults. To stop earlier run `kill "$pid"`.

```sh
work=$(timeout 120 mktemp -d)
timeout 120 mkdir -p "$work/vault/notes"
printf 'Example note\n' >"$work/vault/notes/Example.md"
RGO_VAULT="$work/vault" nohup timeout 600 build/web/server >"$work/server.log" 2>&1 </dev/null &
pid=$!
```

Run `timeout 600 web/server/build test` to check cursor history. Set `NODE_PATH` to a directory containing Playwright if needed. With Chromium installed, `timeout 600 node web/test.cjs` creates a synthetic vault, runs the server on loopback and closes both the server and browser. It exercises request guards, compressed responses and ETags, journal migration, incremental updates, two-tab races, offline deletes, background saves, conflicts, picture caching and phone input. Set `RGO_TEST_STATIC` to test a separate staged build.

`RGO_WEB_OUT=/some/folder` builds the web version and the native server there instead of in `build/web`, so that a try-out doesn't touch what is about to be deployed. `RGO_TEST_SERVER` and `RGO_TEST_STATIC` point the browser tests at it.

## Configuration

| Environment | Default | Meaning |
| --- | --- | --- |
| `RGO_VAULT` | required | Existing writable folder. The service user needs to create sibling files and directories. |
| `RGO_STATIC` | `build/web/static` | The entire built static directory, including the compressed copies and matching service worker. |
| `RGO_PORT` | `8787` | Unprivileged listener port. |
| `RGO_BIND` | `127.0.0.1` | Only `0.0.0.0` enables other interfaces. |
| `RGO_ORIGIN` | `http://127.0.0.1:$RGO_PORT` | Exact public origin without a trailing slash. Preserve Host and Origin at the proxy. |
| `RGO_PREVIEW` | disabled | Fixed private HTTP rendering endpoint for site drafts. Use an IP address if there is no resolver in the image. |

The server accepts 128 simultaneous connections and queues excess connections until a slot opens. The browser allows six concurrent picture reads per tab. Failed startup downloads and picture reads retry with a short backoff. The proxy must allow a 50-second long poll and a request body up to 4 MiB. Disable body logging. Keep `/api/` and `/frame/` out of intermediary caches. Mount the vault read-write, keep binaries and static assets read-only, and use an unprivileged user with access to the mount. A minimal image built from the repository root can use the following Dockerfile.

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

The first open gets the visible text and picture metadata from `POST /api/bundle`. The server keeps one gzip copy for the current listing cursor in memory. IndexedDB stores one record per path and commits the cursor with the changed records. On startup the page replays unsent changes and fills Blood's in-memory filesystem. After `vault.handed_over()` JavaScript retains file metadata, the site media manifest and unconfirmed edits. Upgrading from the old snapshot clears the snapshot and needs one online open. The journal survives the upgrade.

Each tab uses a Web Lock for its own localStorage journal. Successive writes to the same note combine until sending begins. A pending save can finish in the background. Long polls stop when hidden or offline and resume on visibility or reconnect. A stale note opens the conflict bar. A refused operation offers a JSON download and retry. If storage fills up, keep the page open and free space before saving again. Keep this origin on a trusted device. Clearing site data removes offline copies and unsent edits.

The server checks Host and any Origin, requires the exact Origin and `X-Rgo: 1` on API POSTs and never opts into CORS.

- `/api/file` accepts one picture read, picture upload, text write, create, rename or move to trash. All writes use `lib/vault`. Replacing, moving and trashing require the previous content version. Folder operations and permanent deletion are unavailable. A rename and its link edits are individual guarded saves. Hidden components and symlinks are excluded.
- When a save accounts for every changed path, its response includes `X-Prev-Cursor` and `X-Cursor`. Only a client at the previous cursor can skip that event. Otherwise the client checks for intervening edits.
- `/api/list` returns the path, version and size of every file the apps share. The Mac app compares it with its own folder to sync.
- `/api/changes` takes the cursor and returns one event with the new cursor and changed paths, or an empty list after 20 seconds. With `X-Wait: long` it waits 50 seconds. The browser posts up to 64 paths to `/api/files`. Missing paths are removals. A second change during that fetch causes a retry from the original cursor. A restart, expired history or larger batch can return `[""]` to request a fresh bundle.
- While a client is waiting, `vault.native.Watcher` triggers a listing on changes and overflow. A safety scan runs after 60 seconds. If the watcher is unavailable the interval backs off from 500 ms to four seconds. The server keeps up to 32 changes in memory. The vault is the only persistent server state.
- Supported text extensions are md, canvas, json, base, planner and txt. Limits are 2 MiB per text file or upload, 16 MiB per bundle or picture read. Viewed pictures are cached by path and file stamp for offline use. The browser evicts the least recently used pictures to stay within 60 MiB. Import any picture the browser can read: one over 2 MiB, or not PNG, JPEG or WebP, is scaled down and converted first.
- `/?file=site/posts/example.md` and `/?new=posts` open the app's site editor. `/api/preview` sends the draft to the configured endpoint with an eight-second timeout. The returned document gets a single-use URL valid for 30 seconds. A separate sandbox policy restricts the frame to site assets and data URLs. Publishing follows the same file operations as the Mac app.

## Mouse, scrolling and history

The wheel and the trackpad scroll a real element behind the canvas (`scroll.js`), so the browser and the system decide how it feels, the same as on any page. Each frame hands the app the distance it went. Nothing here eases, multiplies or predicts it. Touch has its own glide in `fling.js`.

Ctrl or Cmd with the wheel, and a pinch on a trackpad, zoom a canvas. The three mouse buttons reach the app, so right click and middle click work as in the Mac app and the browser's own menu stays away. Letters are sent as text only while something is being written; elsewhere they are shortcuts. Space held on a canvas is a key with a release.

Every page is a step in the browser's history, so Back, the side buttons of a mouse and Android's gesture work. On Android, Back first closes a sheet or window (`CloseWatcher`).

Files in memory get the time they were saved at. Lists sort by it and notice changes by it.

## Phone and keyboard

Install from the browser on HTTPS or loopback. The server prefers Brotli, then gzip, then the original asset. Each encoding has its own ETag. Static requests revalidate with `no-cache`, while API and preview responses use `no-store`. The service worker reuses downloaded bodies on a 304 and checks `X-Rgo-Build` before caching the shell and fonts. Ship the entire static directory with the matching binary and restart the process on each update. A page looks for a new version every five minutes and whenever it comes back into view. It moves to it by reloading once it is hidden or has been left alone for 30 seconds, with its tabs, places and unsent edits kept. Safe-area insets, keyboard height and touch capability go into `State.mobile`. The host sends pointer IDs, positions in CSS pixels and monotonic milliseconds to `app.touch`. Kinds 1 through 5 mean down, move, up, cancel and long press. Consumed gestures belong to the app. Other vertical drags scroll with momentum. A long press in text starts selection by dragging and offers copy and paste.

Cmd+P opens notes, Cmd+Shift+P opens the command palette and Cmd+R renames. Ctrl also works. The browser or OS may reserve Cmd+N, Cmd+T, Cmd+W, print or reload even in a standalone window. Use the command palette or tab buttons when a key never reaches the page. A native input receives composition, paste and dictation. The canvas uses its own selection and caret.
