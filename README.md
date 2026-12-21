# FB2 to EPUB — CrossPoint Reader plugin

> **Vibecoding project.** Built end-to-end with an AI assistant (MultiTool).
> Not professionally reviewed; use at your own risk. Report bugs via issues.

**Русская версия:** [README.ru.md](README.ru.md)

A plugin for [**CrossPoint Reader**](https://github.com/crosspoint-reader/crosspoint-reader)
firmware: it converts **FB2** and **FB2.ZIP** books to **EPUB** right in the
browser of your phone or computer. Finished books are saved to the reader's SD
card. The firmware is never modified.

## What it can do

- Converts **FB2** and **FB2.ZIP** to **EPUB**. All work happens in the browser
  of the connected phone or PC — the reader only stores files.
- Adds books from your phone/PC (pick or drag & drop) to the `/books` folder on
  the reader.
- Converts books that are **already on the reader** — one by one or all at once.
- Optionally optimizes the EPUB for the reader screen: shrinks and grayscales
  images and removes extra fonts (using the built-in CrossPoint optimizer).
- Never overwrites files: on a name collision it adds “ (2)”, “ (3)”… Can skip
  books that are already converted.
- Three file-name options: “Title — Author”, title only, or same as the source
  file.
- Full nested table of contents: every chapter and titled subsection is a
  separate page and TOC entry. Untitled front matter (imprint, epigraph) stays
  in the book without fake “Chapter 1/2” entries; part titles (“BOOK I”) are
  shown as a kicker above the first chapter, without empty pages. Large
  chapters can optionally be split — the TOC stays the same.
- Handles chapter titles drawn as images: the image is used as the heading
  instead of duplicating it with text.
- Handles footnotes and notes (`notes`, `comments`, `footnotes`), with `↩`
  backlinks.
- Russian and English interface.

## How to use

1. Connect the reader to Wi-Fi and start **File Transfer** (web server) on it.
2. Open `http://crosspoint.local/plugins` on your phone or computer.
3. Find the **FB2 to EPUB** card.
4. Drop or pick `.fb2` / `.fb2.zip` files — they will be saved to `/books` on
   the reader. Or choose a folder on the reader and press “Convert” /
   “Convert all”.
5. Optionally enable “Optimize for the reader screen”. Other settings are in
   “Optimization settings” (with “For the reader” and “Economy” presets).
6. Progress (bar and stage) appears under the button you pressed; the result
   stays there when done. Keep the page open while conversion runs.

Original files stay untouched on the reader.

## Installation

**From Plugin Hub:** open Community Plugins, find **FB2 to EPUB** and install;
updates are there too.

**Manually:** copy the contents of `fb2-to-epub.crosspoint-plugin/` to
`/.crosspoint/plugins/fb2-to-epub/` (also works: `/plugins/fb2-to-epub/` or
`/.plugins/fb2-to-epub/`). In the reader enable
**Settings → Connectivity → Plugins** and open `http://crosspoint.local/plugins`.

**Requires:** [CrossPoint Reader](https://github.com/crosspoint-reader/crosspoint-reader)
2.0.0 or newer.

## Good to know

- While converting, the reader's web server must be active and the page open in
  the browser.
- The whole book is processed in browser memory; 10–20 MB is fine.
- Image optimization may take a while. If the optimizer fails (e.g. the
  firmware changes its internals), the book is still uploaded without
  optimization, with a warning.
- Footnotes work if the FB2 has correct links and anchors.
- Every chapter, subsection and split part starts on a new page — that's how
  CrossPoint works.
- A full-featured browser is required (phone or PC).

## For developers (short)

- The plugin is browser-side: `plugin.js` (UI, reading/writing, progress) and
  `fb2.js` (conversion core, no UI). No build step — updating means replacing
  files on the SD card.
- Dependencies come from the firmware: `/js/jszip.min.js`, `/js/epub-optimizer.js`.
  No external services or network, fully offline.
- Files are read and written via same-origin endpoints `/api/files`,
  `/download`, `/upload`, `/mkdir`. Existing files are never overwritten.
  Upload goes over WebSocket (port 81) with an HTTP fallback (HTTPS pages and
  partial-upload collisions go straight to HTTP with a new name).
- Package: `manifest.json` (`name: fb2-to-epub`), `plugin.js`, `fb2.js`,
  `README.md`. Installed via Plugin Hub from a GitHub Release; release files
  must match the package contents.
- Converter core is based on
  [AlekseyFadeev/epub-converter](https://github.com/AlekseyFadeev/epub-converter) (MIT).
- API references — in the firmware repository: `docs/sd-plugins.md`,
  `docs/webserver-endpoints.md`, `plugin-host.js`, `epub-optimizer.js`.
