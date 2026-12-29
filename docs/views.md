# Views

rgo-app is a set of purpose-built views over plain files. Rodrigo never edits `.base` files and
doesn't want to browse a file tree, so there is no Bases engine and the sidebar lists places, not
files. A place is a view that knows its content.

## Sidebar

Short and flat: Tasks, Notes, People, Quarters, Daily, then Site with its own places (Posts, Pages,
CV, Uses, Faves, Socials). No individual files, no Favorites copy of Notes, no Trips for now. The
small calendar stays at the bottom. Its collapse button sits first in the tab
bar and stays there when the sidebar is hidden.

## Places

- **Notes** (`lib/grid`): a mosaic of cards like Google Keep, over `notes/` and `inbox/`. Pinned
  first, then most recently changed. A card shows the title, a real preview of the text, checkboxes
  and its first picture. New note is one key.
- A note's **sheet** has one of the colors in `lib/look/paper.blood` and one of the drawings in
  `lib/look/scene.blood`, or neither. That is for its card: the open note keeps the app's page with only
  a hint of the color (`look.page_palette`), since more distracts from the text. The panel that chooses
  it (`app/papers.blood`) stays open while trying. Draw everything on a sheet with the palette
  from `look.note_palette`, never with the page's. `app/scene_demo.blood` writes the drawings to a
  folder to look at.
- **People** (`lib/grid`): a grid of portraits and names, from notes tagged `person`. Initials until
  there is a picture.
- **Daily** (`lib/year`): one large scrolling calendar of every month of every year. A dot for a day
  with a note, two when it holds a lot, like the small calendar.
- **Quarters** (`lib/year`): a year as four quadrants with each quarter's goals, scrolling through
  years. Goals can be ticked and added in place.
- **Tasks** (`lib/board`): projects keep their logos, tasks their priorities.
- **Canvas** (`lib/canvas`): the open JSON Canvas format, working like Obsidian's.
  Canvases are listed with everything else: in Notes, or in Pages when they are in `site/pages/`.
- **Diagrams** (`lib/diagram`): a ```mermaid block in a note shows as the diagram it describes, drawn
  by the app itself. With the caret inside, the text shows with the diagram under it.
- **Site** (`lib/site`): writing for rgo.pt. Posts at a glance with status, quick new post, an editor
  that suits a post, pictures, preview, checks and publishing.

## Mouse

A right click opens `look.menu` at the pointer for what is under it (a tab, a card, a task), never a
window in the middle. A middle click or Cmd+click on something that opens a note opens it in a new
tab, and a middle click on a tab closes it. What can be undone needs no confirmation: it shows an
Undo for a few seconds.

## Metadata

Pins, card backgrounds and portraits live in the note's own frontmatter (`pinned: true`,
`color: orange`, `background: night`, `cover: "[[picture.jpg]]"`), so they sync and stay readable anywhere. Edit them with
`vault.set_property`, which leaves every other byte alone.

## Shortcuts

His own: Cmd+P notes, Cmd+Shift+P commands, Cmd+Shift+F search everything, Cmd+Shift+E sidebar.
Ctrl works in place of Cmd for these. Cmd+F finds in the open note, Cmd+Shift+A adds a task from
anywhere, Cmd+; adds a property, Cmd+E shows the page on the website, Cmd+Option+Left and Right
step through daily notes. Everything else is in `app/features.blood`.

While writing: Cmd+X and Cmd+C without a selection take the whole line, which pastes above the line
the caret is on. Cmd+Shift+K deletes lines, Option+Up and Down move them (with Shift, copy them),
Cmd+L makes or ticks a checkbox, Cmd+K makes a link, Cmd+/ hides text in a comment. They live in
`lib/edit/whole.blood` and `press`.

## Checkboxes

The letter between the brackets says what a box is, as in the Minimal theme: `[/]` half done, `[-]`
cancelled, `[>]` moved, `[<]` scheduled, `[!]` important, `[?]` question, `[*]` star and more. The list
is in `lib/edit/box.blood`. A right click or a long press on a box offers the common ones.

## Phone

Below 680 pt with a touch screen the app has its own layout: a header, a drawer, a round button at the
bottom right and sheets. The gesture rules are written at the top of `app/mobile.blood`.

- Notes and People run under their header. It leaves exactly as far as they scroll, comes back with the
  first look up, and finishes its move when it is left half way.
- `look.modal` turns into a sheet by itself. Contents that need a height take it from
  `p.sheet.room(v.height())`.
- Ask `p.sheet.on` before giving something to press less than `look.TOUCH` (44 pt).
- Nothing may depend on hovering or on a key.
- `RGO_PHONE=1` opens the app as a phone (`RGO_PHONE=360x740` for another size) and `RGO_TOUCH` plays
  a finger for pictures. `app/finger.blood` lists its steps.

## Speed and memory

These two goals outrank features. Measure them in a release build and put the numbers in the report.

- Opening any place: under 16 ms of our own work. A keystroke or scroll: under 2 ms.
- Whole app under 120 MB with pictures on screen, about 50 MB of which is the window itself.
- Draw only what is visible. Do the work once in `refresh`, never in `draw`.
- Keep in memory what is small and needed often (the index, card previews of a few hundred bytes).
  Read the rest from disk when it is shown, and drop it when it isn't. Never keep every note's text
  or any full-size picture around.
- Decode pictures at the size they are shown, one per frame, through the shared cache in
  `app/pictures.blood`. Views report which pictures they want and at what width.
- Prefer one clear cache with an obvious rule for when it is stale over several clever ones.
