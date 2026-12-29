# rgo-app

Rodrigo's personal notes app, written entirely in Blood 0.0.26. It opens an ordinary Obsidian
vault: Markdown files and folders are the only source of truth, with no server and no private
database. It replaces one person's Obsidian workflow, not Obsidian.

What each view is for is in `docs/views.md`. Read it before touching any UI.

## Goals, in order

1. Never lose or mangle a note. Writes are atomic and touch only what changed.
2. Fast: window with content in under 150 ms, keystroke to frame under 8 ms, under 120 MB.
3. Beautiful. The current Obsidian setup (`~/.cache/rgo-app/obsidian-reference.png`) is the floor.
   Same fonts, colors and calm density, with better spacing, alignment and states. No decoration.
4. Easy to extend. New features arrive often.

## Shape

`app` owns the window, tabs, shortcuts and wiring. Each feature is a package in `lib/`:

| Package | Owns |
|---|---|
| `look` | palette, faces, icons, shared visual primitives |
| `vault` | listing, index, frontmatter, links, atomic writes, file watching |
| `mark` | Markdown line parser for live preview (pure) |
| `edit` | the live-preview editor widget |
| `tasks` | tasks, repeats, natural dates, calendar events (data, no UI) |
| `board` | the Tasks & Goals views |
| `grid` | the Notes mosaic and the People grid |
| `year` | the Daily calendar and the Quarters view |
| `canvas` | JSON Canvas boards |
| `diagram` | native Mermaid layout and drawing |
| `side` | sidebar places and the small calendar |
| `find` | quick switcher, command palette and global search modals |
| `site` | writing, checking and publishing the website in `site/` |
| `form` | typed forms over a note's properties |
| `mac` | the web view and `rgo-app://` links (macOS only) |
| `sync` | Keeps the vault in step with the web version's copy while the app is open; `sync.native` is its HTTPS half |

A package with UI always has the same four pieces, so a new feature is a new package plus one
registration in `app/features.blood`:

```blood
pub struct State { .. }                        // plain data
pub enum Msg { .. }                            // what can happen inside the view
pub enum Action { OpenNote(str) .. }           // what it asks the app to do
pub fn draw<M: std.Clone + std.Storable>(s: State, .., p: look.Palette, mut v: ui.View<M>, wrap: |move Msg| -> M)
pub fn on(mut s: State, .., move msg: Msg, mut out: Vec<Action>)
```

`draw` never does I/O or heavy work. `on` returns requests through `out` and does not reach into
other features. Packages depend on `look`, `vault`, `tasks` and `mark`, never on another view or
on `app`.

The Blood checkout for reading source, READMEs and tests is `~/.cache/rgo-app/blood-src`.

## Rules

- Everything is Blood. The two exceptions are the browser shell in `web/static` and the site preview,
  which shows the site's own page in the system's web view.
- Colors, sizes and icons come from `look`. Icons are Lucide names.
- Preserve unknown frontmatter, metadata fields, line endings and formatting byte for byte.
- Never open `~/2ndbrain` from a test or tool. Use `~/.cache/rgo-app/fixture-vault`, which is
  read-only and private: copy it to a temp folder to write, and never commit its contents.
- The repository is public. Pictures and examples in it come from `tools/demo FOLDER`, an invented vault.
  Never publish a picture of real notes.
- Test behavior that matters, in sibling `*_tests.blood` files. A test in `foo_tests.blood`
  shares namespace `foo`, so its name must not match a function in `foo`.
- Commits are `type(scope): subject`, with no attribution trailers.

## Commands

```sh
tools/pkg NAME check        # one package, isolated from unfinished work in the others
tools/pkg NAME lint
tools/pkg NAME test
tools/pkg app run app.NAME_demo.main
blood check && blood test   # everything, before finishing
STAGED=1 BOX=main tools/pkg mark check   # stage what is in the git index into build/pkg/main
tools/bundle install        # release build into ~/Applications
```

`tools/pkg` takes `WITH="edit look"` to include the working copies of other packages and `BOX=name`
for a build folder of its own.

## Several agents at once

They share this checkout and its git index. Commit through a private index (`GIT_INDEX_FILE`, read
from HEAD, with only your own files added), so nobody's half-finished work lands in your commit. In
a file someone else is also editing, stage only your own lines.

## Web and deployment

`web/README.md` covers the browser version. It runs at app.rgo.pt on rgo-nas, deployed with
`~/.config/home/modules/shared/rgo-app/deploy.sh`. A rename or trash is a delete to LiveSync, so
the server must never share a folder with a LiveSync user that may not delete.
