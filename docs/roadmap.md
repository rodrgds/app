# Roadmap

Ideas to keep in mind. Nothing here is being built yet.

## One request, every device updated

Rodrigo wants to ask an agent for a change and have it reach his Mac, his Linux machine and his
Android phone without installing anything by hand. Until then the phone keeps using Obsidian on
the same vault, through LiveSync.

The likely shape, not tested yet:

- Android: a small APK that rarely changes loads the app from one native library. It downloads
  new versions in the background and opens them on the next start. Android 17 needs the file
  marked read-only before loading it.
- macOS and Linux: the app downloads the new build and switches to it on restart.
- Releases are signed and hosted on the VPS. Each device checks the signature and goes back to the
  last version that worked if the new one crashes.

What this asks of the code today: keep `vault`, `mark`, `tasks`, `base`, `find` and `sync` free of
desktop assumptions, and keep views usable at narrow widths. The phone needs its own navigation,
and the editor has to work with Android's keyboard, which is the main risk. Blood's own `ui`
package has an Android host, so a second UI toolkit is not needed.
