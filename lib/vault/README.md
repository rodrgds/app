# Vault

Call `vault.list(root)` for the first paint. Pass an optional list of frontmatter
keys to retain, for example `vault.list(root, ["color"])`. For full properties,
headings or links use `vault.parse(text)` on the current text. Backlinks read
only the notes that contain links. `vault.parse_all(mut index)` then fills
the Markdown fields and name cache. `vault.open(root)` does both. Source lines
are zero-based. Paths in the index are the actual on-disk spellings. Only lookup
keys are case folded and canonically decomposed. Invalid UTF-8 stays listed and
`read` refuses to open it as text.

Use `read_text` for read-only consumers such as search. For edits keep the
`Version` returned by `read`, `create` or `write` with the original buffer.
`Version.of(text)` identifies an exact buffer that an action will replace.
`write` checks the current bytes under an advisory lock, verifies the path still
names that version, and uses SystemFs's durable sibling replacement. A process
that ignores locks could still race the final check. The Fs service also uses
path-based calls, so ancestor checks assume directories are not being swapped
for symlinks concurrently. A move and its guarded link updates are separate
file operations. Re-read after an error, since rollback is best effort.

## Watching from ui.app.Runner

On macOS the app starts `mac.Changes` before listing files and catches up once
when the main queue starts delivering events. A directory event or a lost
batch requests a full rescan. The stream wakes the window without polling.
The optional `vault.native` package keeps the native watch dependency out of
consumers that only need note data. The app can add this dependency in its
package manifest.

```blood
Dep { name: "vault.native", source: .Path { path: "../lib/vault/native" }, caps: [.Clock, .Env, .Fs], allow_ffi: true }
```

Open one linear watcher per vault, outside the UI state. Provide `std.os.Libc`
alongside `std.sys.Host` and `ui.WindowHost` at the app entry point. The timer
is the runner's idle wait cap. No extra thread or platform-specific fd is needed.

```blood
let w = vault.native.Watcher.open(s.root)?
defer vault.native.Watcher.close(move w)
r.set_idle_wait_ms(100)
while r.next(mut s, shell, draw, on) {
    let paths = w.poll()?
    if !paths.is_empty() {
        vault.refresh(mut s.index, paths)?
        r.invalidate_all()
    }
}
```

`poll` calls `watch.Watch.next_batch` with zero wait. It can return an empty
vector until the 35 ms coalescing interval ends. A batch containing `""`
signals overflow and `refresh` rebuilds the index. Reopen the watcher when the
vault root changes. Route changed open buffers through the app's conflict
handling before reloading. When no watcher is available, check for changes on
focus and on a timer with `vault.changes(s.index, s.root)`. That fallback stats
the tree and should stay off the per-frame path.

Run `tools/pkg app build app.vault_demo.main` and then
`build/pkg/app/ws/out/app.vault_demo.main [ROOT]` for release timings.
The default is the read-only fixture. Run the native integration test with
`blood test vault.native`.

## API

File operations take the trusted root separately from vault-relative paths,
need `std.sys.Fs` and fail with `vault.Error`. The two frontmatter operations
are pure and fail with `InvalidFrontmatter` if a safe edit cannot be identified.
They support top-level keys in block mappings and leave the body untouched.
Read the note, edit its text in memory, then save with its original version.

```blood
list(root: str, move keys: Vec<str> = []) -> Index
parse_all(mut index: Index)
open(root: str, move keys: Vec<str> = []) -> Index
parse(text: str) -> Metadata
lookup(index: Index, path: str) -> Option<view Entry>
children(index: Index, folder: str) -> Children
read_text(root: str, path: str) -> str
read(root: str, path: str) -> Document
write(root: str, path: str, text: str, expected: Version) -> Version
resolve(index: Index, source: str, target: str) -> Option<str>
resolve_link(index: Index, source: str, link: Link) -> Option<str>
backlinks(index: Index, path: str) -> Vec<str>
create(root: str, path: str, text: str) -> Version
create_note(root: str, desired: str, text: str = "") -> str
make_folder(root: str, path: str)
rename(root: str, from: str, to: str)
trash(root: str, path: str)
changes(old: Index, root: str) -> Vec<str>
refresh(mut index: Index, paths: Vec<str>)
set_property(text: str, key: str, value: Value) -> str
remove_property(text: str, key: str) -> str
edit_property(text: str, key: str, value: Option<Value>) -> str
```

`create` refuses an occupied path. `create_note` returns the actual path after
adding a number if needed. `trash` moves the item to the vault's `.trash/` and
numbers collisions. Call `refresh` after mutations. Pass a parsed `Link` to
`resolve_link` so relative Markdown destinations keep their source directory.
