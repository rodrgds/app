# Sync

Experimental LiveSync support for a standard Obsidian folder. Leave it off on real notes until a disposable copy has been checked with the phone. There is no app startup hook.

## Calling it

Construct `sync.Config { root, home, database }` with absolute canonical directories and a canonical HTTPS database URL, without userinfo or a trailing slash. Only plain HTTP on literal `127.0.0.1` is accepted for testing. Set `enabled: true` explicitly to allow apply or live sync. Leave `push_deletions` false unless deleting remote files is intended.

Provide the following services at the app boundary.

- `std.sys.Fs` and `std.sys.Clock` come from `std.sys.Host`.
- Implement `sync.Guard.obsidian_open(root: str) -> bool`. Return true on uncertainty. Run only one worker per vault.
- Implement `sync.Transport.request(database: str, target: str, body: Option<str>) -> sync.Response fails { sync.Error }` or provide `sync.Curl(user, password)`. None is GET and Some is PUT. Passwords belong only to the caller. The bundled adapter uses macOS `/usr/bin/curl` via `std.sys.Process`, with default certificate verification, no redirects and an empty child environment. It passes authentication and JSON on stdin. The Blood HTTP client would require extra capabilities in the app manifest. No workspace grants are needed.
- Provide `std.tasks.PoolTasks` for the live worker.

`sync.run(config)` returns a read-only plan, including blocked plans. Inspect actions, conflict copy names, skipped paths and `blocked`. `sync.run(config, .Apply)` computes a fresh plan, then applies it if allowed. Both calls block. Use `sync.with_worker(config) { progress => ... }` around the UI loop to run the initial pass, longpoll and retry in a scoped task. Read `sync.status(progress)` on the UI thread. Returning cancels and joins the worker. A running curl process can take up to 27 seconds to finish. Offline retries start at 500 ms and back off to 30 seconds.

## Demo

```sh
BLOOD_CC=/usr/bin/clang tools/pkg app run app.sync_demo.main -- http://127.0.0.1:5984/synthetic /absolute/test-folder
```

Append `plan` or `apply` and optionally a username. The demo prompts without echo when given a username. It refuses protected paths and conservatively blocks standard vaults with a .obsidian directory while Obsidian is running. It cannot recognize a custom Obsidian configuration directory. Use a disposable folder only.

## Safety and scope

- The checkpoint and common ancestors are **plaintext** in a private, version-checked file under `~/Library/Application Support/rgo-app/sync`, keyed by vault and database URL. Plan never writes it. Keep this directory private. A failure can leave completed writes in place. The checkpoint advances only after the whole pass succeeds.
- LiveSync version 12 and version 13 with no declared features are accepted. Require an unlocked milestone and PREFERRED settings. Read node info if present. Never create databases, register nodes or modify shared settings. Refuse encrypted, obfuscated, compressed, case-sensitive, incompatible or unknown formats. IDs prefixed with `i:` are skipped before any body request.
- UTF-8 only, up to 50 MiB per file. LiveSync text extensions are md, txt, svg, html, csv, css, js, xml and canvas. A UTF-8 .base uses base64 newnote chunks. Other extensions are skipped. The vault API cannot safely write arbitrary binary bytes. No Unicode normalization, case-only renames or Greek capital sigma in paths. Refuse ambiguous case collisions and multiple winning revision branches.
- Old text enables line-based three-way merge. Large edits use a conservative replacement range when the changed region exceeds a million line pairs. Overlap or absent ancestry creates an exclusive numbered local conflict copy before the original receives the remote version. Copies are ordinary notes on the next pass. An edit takes precedence over a deletion. Remote removals use vault trash after a fresh version check. Trash has no atomic expected-version parameter.
- Apply refuses at least five changes affecting over a third of active files or at least two deletions affecting over a tenth. A large initial import can be blocked. There is no bypass. Unchanged passes still scan the folder. The adapter starts one curl process per request.

## Compatibility evidence

The codec tests use the vendored Self-hosted LiveSync 1.0.54 release. Generate the expectations by evaluating only its `path2id_base` (obfuscation off, lowercasing on), `splitPiecesRabinKarp` (102400 bytes, minimum 20), and `XXHash64HashManager.computeHashWithoutEncryption` with that bundle's xxhash WASM on synthetic Blobs. Prefix hashes with `h:`. The large fixtures check the bundle's h64 of comma-joined child IDs. They cross the adaptive scaling, 1 MiB stream block and 4 MiB split-mode boundaries.

A loopback mock captured the CLI's actual leaf and metadata PUTs. The bundle's `respondEntryFromMeta` with a mock chunk reader, then `readContent`, reproduced a 32-byte Markdown file with quotes, backslash, tab, Unicode and CRLF, and a 103000-byte two-chunk UTF-8 .base exactly. This verifies those reader paths only. No live CouchDB, Obsidian client replication or real vault was exercised.
