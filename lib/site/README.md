# Site and properties

Both packages are pure. The host owns the editor buffer, file versions, clock,
clipboard, file chooser, image cache and browser. Lines are zero based.

## Collection and note lifecycle

```blood
let s = site.new()
s.today = std.time.format_date(std.time.utc(now).date)
for path in site.refresh(mut s, index) {
    site.put(mut s, path, vault.read(root, path)?.text)
}
site.resize(mut s, w, h)
site.show(mut s, "posts")
site.draw(s, p, mut v) { move m => Msg.Site(move m) }
site.on(mut s, move msg, mut out)
```

Pass a listed or parsed index. Feed paths in the order returned, using unsaved
buffer text in preference to disk. Feed once per index change, outside draw.
Media and snapshot summaries come first. The package retains no note bodies.
Call show for posts, pages, cv (includes cv-skills), uses, faves or socials.
The collection reacts to N, /, arrows and Enter. Clear the editor with
site.close when leaving a note or panel.

- On Open, call `site.edit(mut s, path, text)` and pass the body offset it
  returns to the editor. Call again on revision changes. Draw
  `site.header(s, width, p, mut v, wrap)` above the body in the same scrolling
  column, reserving `site.header_height(s, width)` points.
- On Read, call `site.edit(mut s, path, text, true)` to show the panel.
  Jump opens the note at the given original line. Focus goes to cmds.focus.
- For Property, call `site.apply(patch, current_text)?`. The current buffer
  must match the one used to draw the form. Save the result with the version
  that produced that buffer, then call edit again. Never write an old edit
  with a freshly read version. On Changed, reload and let the author retry.
- On Preview, show the entry `site.editing(s)` rendered by the site. `preview.blood`
  has the whole protocol: send `preview_request`, show `preview_page(answer)`, and
  hand over the pictures its title asks for with `preview_picture`.
- For Publish, take one wall-clock reading. Pass it to
  `site.publication(request, current_text, now, std.time.local(now)?, mut steps)?`.
  Apply steps in order, stopping on failure. Create is exclusive. Write uses
  the version loaded for that path. DeleteSnapshot only targets the adjacent
  snapshot and must check its version too. Refresh the index after success.
  The two files are separate operations. A failed second write needs a
  reload and retry. A rename or deletion of a note also needs the host to
  move or trash its snapshot using `site.snapshot_path(path)`.

## Pictures

Use `site.wanted(s)` for visible paths and point sizes. Decode one per frame at
display scale. Call `site.image_ready(mut s, path, site.Image { id, w, h })`,
using ID zero for a failed decode. Remove stale IDs from s.images when
evicting them from the host, and release all textures on leaving the view.

For PickPicture, resolve form.Source.Pick through the chooser, Paste through
the clipboard, File through the supplied local path, and Bytes through a
temporary file removed after the copy. Forward a native drop or image paste
as `site.Msg.Edit(.Form(.Image(key, source)))`. The host must route native
events because ui.InputKind carries no file payload. Check the image format
and dimensions. Keep the original file name for extension selection.
Use `site.suggested_name(original)` for the editable default.

Call `site.insert_picture(s, asset, latest_media_json, now, mut steps)?`.
Pass empty text only for a missing index. Create site/assets if necessary.
Copy exclusively, save media.json with its original version, then apply
Property to the same note or Insert the returned Markdown at the cursor
(empty asset.key). Stop on failure. Refresh the index before the next import.

## Ordinary properties

Start with `form.infer(text, parsed.props.view_of())`. Fill f.today and
optionally supply f.fields[i].options from the vault for link suggestions.
Reserve `form.height(f, width)` and call `form.draw(f, width, p, mut v, wrap)`.
Pass events to `form.on(mut f, move msg, mut out)`. Apply Change with
`form.apply(patch, current_text)?` and rebuild on successful save. Resolve
OpenLink against the source note. For `form.wanted(f)`, resolve each target
through vault.resolve, decode at the requested size and insert a
`form.Thumbnail { id, w, h }` in f.thumbnails under the request's key.

## Local demo

Build with `tools/pkg app build app.site_demo.main --release`. Pass a temporary
vault copy as the first argument. The second argument is a screenshot prefix,
`bench` for 500 synthetic posts, `memory` to sample window RSS without capture,
or `audit` for private tab-separated status and schema results. Omit it for an
interactive read-only demo. File and browser actions are never carried out.
