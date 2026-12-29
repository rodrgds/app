<img src="assets/icon.png" width="72" height="72" alt="">

# rgo-app

[![Blood 0.0.26](https://shieldcn.dev/badge/Blood-0.0.26-B1361E.svg)](https://blood-lang.org)
[![macOS and web](https://shieldcn.dev/badge/Runs%20on-macOS%20%2B%20web-202020.svg?variant=secondary)](#running-it)
[![MIT license](https://shieldcn.dev/badge/License-MIT-202020.svg?variant=secondary)](LICENSE)

My notes app. It opens the same folder of Markdown files I use with Obsidian and has the things I need built in: tasks, daily notes, quarterly goals, canvases, diagrams and writing for [rgo.pt](https://rgo.pt). It's written in [Blood](https://blood-lang.org), draws its own interface and has to stay fast and light on memory.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/notes-dark.png">
  <img src="assets/screenshots/notes-light.png" alt="Notes as a mosaic of cards with pictures, lists and checkboxes, next to a short sidebar with a two-week calendar">
</picture>

## What's in it

- **Files first.** Notes are Markdown files in folders. Pins, colors and covers live in each note's frontmatter. Saves are atomic, and properties the app doesn't know stay as they were.
- **Notes** are a mosaic of cards, with a live-preview editor behind each one.
- **Tasks** read and write checkboxes in daily notes. Type `Climb every mon, wed, fri #Personal @gym` and the date, project and label are picked up.
- **Daily and Quarters** show every day with a note, and each year's goals in four quadrants.
- **Canvas** opens and edits [JSON Canvas](https://jsoncanvas.org) files.
- **Diagrams** in `mermaid` blocks are drawn by the app itself, without a browser or JavaScript engine on the Mac.
- **Search** has a quick switcher (`⌘P`), a command palette (`⌘⇧P`) and full-text search (`⌘⇧F`).
- **Site** has editors for posts, pages, CV and lists, with a live preview and checks before publishing.

<details>
<summary>More pictures · tasks, diagrams, canvas and goals</summary>

![Upcoming tasks grouped by day, with calendar events, projects, priorities and labels](assets/screenshots/tasks.png)

![A note with a flowchart and a sequence diagram drawn from Mermaid text](assets/screenshots/diagram.png)

![A canvas with linked cards, a checklist and a picture](assets/screenshots/canvas.png)

![Quarterly goals for 2026 and 2027, four quarters per year](assets/screenshots/quarters.png)

</details>

## On the phone

The web version runs the same Blood code, compiled to WebAssembly. It installs as an app, works offline and has its own phone layout, with sheets and a drawer that follows your finger.

<p>
  <img src="assets/screenshots/phone-notes.png" width="32%" alt="Notes on a phone, in two columns of cards">
  <img src="assets/screenshots/phone-tasks.png" width="32%" alt="Upcoming tasks on a phone">
  <img src="assets/screenshots/phone-diagram.png" width="32%" alt="A note on a phone, with the flowchart turned vertical to fit">
</p>

A small server, also in Blood, gives it access to the vault. **It has no login**, so keep it on a private network. Mine is only reachable through Tailscale. [Building and hosting the web version](web/README.md).

## Running it

You need a Mac with Apple silicon, Xcode's command line tools and [Devenv](https://devenv.sh), which brings the right version of Blood. There are no ready-made downloads yet.

```sh
git clone https://github.com/rodrgds/app rgo-app
cd rgo-app
devenv shell
tools/bundle install     # builds ~/Applications/rgo-app.app
```

Try it on an invented vault first:

```sh
tools/demo ~/rgo-demo
~/Applications/rgo-app.app/Contents/MacOS/rgo-app ~/rgo-demo
```

To use your own, put its path in `~/Library/Application Support/rgo-app/config.json` and open the app normally:

```json
{ "vault": "/Users/you/notes" }
```

> [!NOTE]
> I built this around how I work, so it expects my folders: `notes`, `inbox`, `daily`, `quarters` and `site`. The website part only knows how to preview and publish mine. Fork it, change it, take pieces of it. Keep a backup of your vault, this is young software in a young language.

## Finding your way around

`app` holds the window, tabs and shortcuts. Each feature is its own package in `lib`, with plain state, messages and a `draw` function.

[How the code is organized](AGENTS.md) · [What each view is for](docs/views.md) · [Speed and memory](docs/performance.md) · [How sync works](lib/sync/README.md) · [Ideas for later](docs/roadmap.md)

## Credits

- [Blood](https://github.com/anomalyco/blood) is the language, and its `ui` package does the windows and drawing.
- [Flexoki](https://stephango.com/flexoki) by Steph Ango gives the colors, [Geist Serif](https://github.com/vercel/geist-font) by Vercel the type and [Lucide](https://lucide.dev) the icons.
- [Obsidian](https://obsidian.md) is where the workflow comes from. My [Obsidian setup](https://github.com/rodrgds/obsidian-setup) is the plugin version of it.
- [Mermaid](https://mermaid.js.org) defines the diagram syntax, and [Pele](https://pele.run) set the bar for how they should look.
- [Self-hosted LiveSync](https://github.com/vrtmrz/obsidian-livesync) by vrtmrz carries the same vault to Obsidian on my phone.

The code is [MIT](LICENSE). Geist is under the [SIL Open Font License](assets/fonts/LICENSE-geist.txt) and Lucide under the [ISC license](lib/look/LUCIDE-LICENSE).
