# Sync

Keeps the vault folder in step with the copy behind the web version, through the same requests the web app makes. It runs inside the app while the app is open. Set `"sync": "https://app.rgo.pt"` in `config.json` to turn it on.

Two threads, both asleep unless something happens. `listen` sits in one request that the server answers when a file changes, or after 50 seconds. `work` waits for that, or for the folder watcher, and brings both sides together. Nothing is looked at on a timer.

## What it does

`Engine.pass` compares three versions of every file that differs: here, on the server, and the last one both had. A version is the BLAKE3 hash of the content. The last one is remembered outside the vault, in `~/Library/Application Support/rgo-app/sync`, with the file's metadata, so an unchanged file is never read. Deleting that folder costs one full comparison and nothing else.

| Here | On the server | Result |
|---|---|---|
| edited | same | sent |
| same | edited | written here |
| edited | edited, other lines | combined |
| edited | edited, same lines | the later edit stays, the other is kept as “(other version)” |
| deleted | same | moved to the server’s `.trash` |
| same | deleted | moved to `.trash` here |
| edited | deleted, or the reverse | the edit stays |
| moved | same | moved there too |

Every write names the version it replaces, on both sides, so an edit made meanwhile makes the step fail and the file is looked at again. If more than 20 files and a fifth of the vault disappear at once, nothing is deleted and the app says so.

The other version of a data file goes to `.trash`, and that of a website note to `notes/`, because either would otherwise show up twice.

Notes up to 2 MB and pictures up to 2.9 MB are sent. Other kinds of files stay where they are.

## Trying it

```sh
web/server/build                          # then run it on a copy, see web/README.md
tools/pkg app run app.sync_demo.main -- http://127.0.0.1:8787 VAULT_COPY STATE_FOLDER 60
```

The app itself syncs a vault given on the command line only with `RGO_SYNC` (the address) and `RGO_STATE` (a folder for what it remembers).
