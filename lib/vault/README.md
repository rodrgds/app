# Vault

Call `vault.list(root)` for the first paint. `vault.parse_all(mut index)` then fills
the Markdown fields and name cache. `vault.open(root)` does both. Source lines
are zero-based. Paths in the index are the actual on-disk spellings. Only lookup
keys are case folded and canonically decomposed. Invalid UTF-8 stays listed and
`read` refuses to open it as text.

Keep the `Version` returned by `read`, `create` or `write` with the open buffer.
`write` checks the current bytes under an advisory lock, verifies the path still
names that version, and uses SystemFs's durable sibling replacement. A process
that ignores locks could still race the final check. The Fs service also uses
path-based calls, so ancestor checks assume directories are not being swapped
for symlinks concurrently. A move and its guarded link updates are separate
file operations. Re-read after an error, since rollback is best effort.

## Watching from ui.app.Runner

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
handling before reloading. On focus, or if native watching is unavailable, use
`vault.changes(s.index, s.root)` with the same refresh path. That fallback
stats the tree and should stay off the per-frame path.

Run `tools/pkg app build app.vault_demo.main` and then
`build/pkg/app/ws/out/app.vault_demo.main [ROOT]` for release timings.
The default is the read-only fixture. Run the native integration test with
`blood test vault.native`.

