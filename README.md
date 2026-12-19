# FB2 to EPUB — CrossPoint Reader plugin

> **Vibecoding project.** Built with an AI assistant (MultiTool) end-to-end.
> Not professionally reviewed; use at your own risk. Bugs welcome as issues.

**Русская версия:** [README.ru.md](README.ru.md)

Browser-side SD-card plugin for [**CrossPoint Reader**](https://github.com/crosspoint-reader/crosspoint-reader)
(MIT, **requires firmware 2.0.0 or newer**) that converts books **FB2** and
**FB2.ZIP** to **EPUB** right in the browser of your phone or computer connected
to the reader over Wi-Fi, and saves the result to the SD card. The firmware is
never modified.

## How it works

CrossPoint 2.0 introduced an SD-card plugin subsystem. The firmware exposes
declarative `device.json` catalogs, actions and the job queue
(`/api/plugin-jobs`), plus **browser plugins `plugin.js`** — JS loaded into the
device's web UI (pages `/plugins`, file manager, `/plugins-run`) and executed
**in the browser of the phone/PC**. This plugin uses exactly that browser model:
the computing load is on the phone/PC, not on the ESP32.

Main flows:

```
1. Add books from your device
   user opens http://crosspoint.local/plugins
     → 'Add books from this device': pick or drag&drop .fb2 / .fb2.zip
     → browser reads the file, converts (fb2.js + JSZip)
     → optional: firmware's built-in optimizer (/js/epub-optimizer.js)
     → POST /upload?path=/books  (/books is created if missing; name collisions
       get " (2)", " (3)"… — existing files are never overwritten)

2. Batch conversion of books already on the reader
   'Convert books already on the reader' lists .fb2/.fb2.zip from a folder
   (default /books), converts one-by-one or all at once ('Convert all')
   with a shared progress bar; results are written next to the source.

3. External automation
   the 'convert' action (args: {path, dest?, optimize?, nameMode?,
   skipExisting?, splitLargeChapters?, maxChapterKb?}) is registered via
   api.registerAction and can run from the job queue (POST /api/plugin-jobs
   + /plugins-run). The action result is a short {"ok": true} — a full path
   does not fit the 192-byte result limit of /api/plugin-jobs.
```

## Package layout

```
.
├── README.md                            this document — project overview & decisions
├── README.ru.md                         Russian version of this document
└── fb2-to-epub.crosspoint-plugin/       plugin package distributed via Plugin Hub
    ├── manifest.json                    plugin metadata (name, title, mount, version, files)
    ├── plugin.js                        browser part: UI, progress, batches, file I/O
    ├── fb2.js                           pure FB2 → EPUB converter core (no UI)
    └── README.md                        short on-device instructions
```

The package installs to any discovery root (`/.crosspoint/plugins/fb2-to-epub/`,
`/plugins/fb2-to-epub/`, `/.plugins/fb2-to-epub/`) with the folder name matching
`name` in the manifest.

## Key decisions

1. **Browser (`plugin.js`), not on-device (`device.json`).**
   CrossPoint documentation puts format conversion in the browser side;
   `device.json` is a declarative dictionary ("catalogs, download, sign-in")
   without arbitrary logic. `plugin.js` gives full JS.

2. **Converter core based on [AlekseyFadeev/epub-converter](https://github.com/AlekseyFadeev/epub-converter)**
   (MIT, single-file, client-side). The core was extracted into `fb2.js`
   without UI or CDN dependencies and extended.

3. **`fb2.js` features:**
   - input **FB2.ZIP** (unzipped with JSZip before parsing);
   - **cover**: `cover-image` in OPF + `meta name="cover"` **and a separate
     `cover.xhtml`** at the start of the spine, `guide/reference type="cover"`
     (for readers that need a dedicated cover page);
   - **`<annotation>`** from `title-info` as a separate "Annotation" chapter at
     the start of the book (included in TOC);
   - **`<style name="…">`** → `<span class="…">`, and `<stylesheet>` body is
     appended to `styles.css` — named FB2 styles work;
   - `toc.ncx` (EPUB 2) + `nav.xhtml` (EPUB 3); **id sanitization and
     remapping** (`buildIdMap`: valid XML ids, duplicates made unique) and
     cross-chapter footnote relinking (`chapter-N.xhtml#id`);
   - **footnote semantics**: note links get `class="note-link"`,
     `epub:type="noteref"` and `id="ref_<id>"`; notes bodies `notes`,
     `comments` and `footnotes` each become a separate notes chapter (with
     `id="notes"`), note sections get `note-section` styling plus a
     `↩` backlink (`<p class="note-backlink">`) to the source link (calibre-style);
   - **table of contents and separate subsection XHTML**:
     every chapter and every nested `<section>` with a `<title>` at any depth
     becomes its own `chapter-N.xhtml` file with its own `<h1>` and its own
     `nav.xhtml`/`toc.ncx` entry (hierarchy preserved; missing ids are
     generated; a nested section without `<title>` stays inside its parent
     chapter and gets no TOC entry; notes/comments stay out of the TOC). TOC
     entries link directly to chapter files (no anchors), so CrossPoint
     resolves the toolbar chapter title per spine file and shows the subchapter
     name, not only the book/part name;
     the single optional setting in "When converting" —
     `Split large leaf chapters (for slow books)` (default off) — is
     independent of the TOC and additionally cuts large chapters at block
     boundaries into 30 / 100 / 350 KB parts (paragraphs, poems, tables and
     images are never broken), each part is a separate `chapter-N.xhtml` spine
     item and adds no TOC entries; parts after the first inherit the chapter's
     TOC title; cross-part links and footnote backlinks are remapped;
     `Don't convert again if the file already exists` (default on) checks the
     target name via FB2 metadata before converting/uploading;
   - **faithful FB2 blocks**: `<empty-line/>` → empty paragraph
     (`&#160;`, not `<hr/>`), `<date>` → right-aligned italic paragraph
     (`.date`), recursive rendering of nested blocks in
     `epigraph`/`cite`/tables (poems, multiple paragraphs, etc.);
   - **real-world FB2 robustness**: XML entity cleanup (`&nbsp;`, `&mdash;`… and
     stray `&`) before parsing; encoding chain: declared → strict UTF-8 →
     windows-1251 → ibm866 → koi8-r;
   - **cover heuristics**: exact `<coverpage>` id → basename/contains match →
     name match (`cover`/`облож`…) → first image; if there is no cover image,
     a **text cover** (title + authors) is generated;
   - **multiple authors** → one `<dc:creator>` per author;
   - **`FB2.inspect()`**: a quick metadata reader (title, authors, filename)
     used by the skip-existing check without building an EPUB;
   - tables, poems, epigraphs, citations; Cyrillic filenames keep `ё`/`й`,
     NFC normalization.

4. **Reuse the firmware's built-in EPUB optimizer instead of duplicating it.**
   `GET /js/epub-optimizer.js` defines `convertEpubFile(file, progressCb) →
   Blob` (grayscale, downscale/crop to screen, font/comment cleanup). The
   plugin loads it on demand (after JSZip) and before calling it installs the
   globals-shim the optimizer expects on the File Manager page. Screen profile
   comes from the `/api/status` `device` field: all supported boards have
   their own profile (see 8a). Defaults mirror the File Manager: quality
   85, grayscale on, auto-crop off, no-op log functions. The "Optimize for the
   reader screen (recommended)" checkbox disables the step. Optimizer globals
   are saved before the call and restored afterwards. If the optimizer fails
   (missing `/js/epub-optimizer.js`, load error, unknown device, conversion
   error), the error/warning is shown in the status and result list and the
   unoptimized EPUB is still uploaded.

5. **JSZip is the only external library**, taken from the firmware
   (`/js/jszip.min.js`), not stored in the plugin. The optimizer is also a
   firmware file. No other dependencies, fully offline.

6. **Read/write via standard same-origin web-server endpoints**
   (`/api/files`, `/download`, `/upload`, `/mkdir`), not `api.writeFile`
   (256 KB limit). Book size is unlimited: EPUB is built in the browser and
   written via `POST /upload` to `/books` (created via `POST /mkdir`); existing
   files are never overwritten, except retrying the plugin's own incomplete
   WebSocket upload (to avoid creating a duplicate ` (2)` copy). Batches run
   sequentially with a progress bar `(i/N) name — stage`.

7. **Upload to SD via WebSocket (port 81) with HTTP fallback.**
   On X4 (ESP32-C3) HTTP upload is slow, and the built-in File Manager uploads
   over WS (port 81, protocol `START:name:size:folder → READY → 4 KB chunks →
   DONE/ERROR`). The plugin uses this fast path for new files; if the file
   name is already taken, the next ` (2)`, ` (3)`… suffix is tried; if WS is
   unavailable (or silent for 15 s), it automatically falls back to
   `POST /upload?path=…` with the same suffix retry on "File already exists";
   `overwrite=1` is used only to replace the plugin's own incomplete WS upload.
   Upload progress feeds the shared progress bar.

8. **Optimizer settings same as File Manager.** The main screen has the drop
   zone, the "Optimize for the reader screen (recommended)" toggle and the
   primary "Convert and upload" button (last); everything else is collapsed
   under "Optimization settings" (placed right after the optimization toggle):
   destination folder ("Save to:"), file name mode, presets "For the
   reader (recommended)" / "Economy", image quality (30/45/60/75/85/95 %),
   reader screen (Auto + every board from 8a, the list appears only for
   "Other device…"), large-image mode (As is / Split horizontally / Split
   vertically / Rotate and fit / Auto (smart)), image rotation (CW/CCW, shown
   only when the selected mode actually rotates images), auto-crop margins
   and split overlap (5/10/15 %, shown only in split modes). When optimization
   is off, only optimizer sections (presets, quality, screen, mode, crop,
   overlap) are disabled: "Save to:", "File name on the reader:" and the "When
   converting" group (skip existing, split chapters, part size) stay active.
   Preset "For the reader" leaves image mode "As is"; "Economy" enables
   "Auto — best fit". Reading options do not depend on the optimization
   checkbox. True-grayscale is always on (as
   in File Manager for e-ink). Image modes follow File Manager eligibility
   rules: H-Split only for landscapes with width ≥ MAX_HEIGHT that don't fit
   the screen, V-Split for height ≥ MAX_HEIGHT, Rotate for landscapes that
   don't fit; covers (cover-image), separators and tiny images (<200×200) stay
   Normal; Auto picks the best eligible mode per image. On X4 (ESP32-C3)
   `DEVICE_EMBEDDED_FONTS=false`, on S3/PSRAM boards `true`.

8a. **All supported devices.** In `/api/status` the `device` field returns
    `BoardConfig::ACTIVE.name` (or `X3`/`X4` on ESP32-C3). The plugin
    recognizes all boards — X3/X4, X4 Pro/Classic, Sticky, Paper Mono, Seeed
    reTerminal E1001, Metalio E-Ink 4 and Plus, EEGO A4, Picco, Waveshare 3.97",
    OnePage, LILYGO T5 S3, M5Paper v1.1/S3, Silkscreen, Murphy M4/M3,
    PaperColor — with their screen sizes and PSRAM/embedded-font flags
    (`DEVICE_EMBEDDED_FONTS` for the optimizer). The Target device list has
    all models; "Auto" takes the device from `/api/status`. An unknown device
    is never guessed as X4: the user can pick the screen manually under
    "Other device…" (manual selection works even when `device` is unknown or
    `/api/status` fails), otherwise optimization is disabled with a clear
    warning in the status while conversion without optimization keeps working.

9. **RU/EN localization.** All UI strings live in the `STRINGS` dictionary
   (`plugin.js`), with a compact Auto / Русский / English selector in the card
   header (`aria-label` = language; stored in `localStorage`); "Auto" follows
   the browser language. Switching language rebuilds the card but keeps
   selected local files and settings. The panel remembers its settings
   between visits in `localStorage` (`crosspoint.fb2toepub.settings`):
   destination folder, naming mode, optimizer/book options, "More" open state
   and presets, controlled by the "Remember settings" checkbox (on by
   default; when off, saved keys are cleared and nothing is stored). The
   "More" summary shows current destination and file-name mode. Progress and
   results sit in one block at the top: `role="status"`, `aria-live="polite"`,
   per-file result list (ok/warning/skip/error) and an "Open file manager"
   button after a batch. The same block lists books on the reader with the
   count; the folder field has the label "Save to:" / «Сохранить в:». The UI
   uses the host theme CSS variables, exposes labels to screen readers,
   supports keyboard operation of the drop zone and uses larger touch targets
   (44/48 px).

10. **Plain JS, no build step**: updating = replacing the folder on the SD card;
    `fb2.js` is loaded via `api.pluginFile('fb2.js')`.

11. **File naming.** A "File name:" select offers three modes:
    - **Title — Author** (default, like the original File Manager metadata
      rename): `Title - Author.epub` from the FB2 `<book-title>` and the
      first `<author>`; sanitized like `sanitizeMetadataFilenamePart`
      (NFC, invalid chars → space, trim dots/spaces, base ≤ 180 chars with
      word-boundary trim); if the title is missing, fb2.js supplies `Untitled`;
    - **Title only**: `slugify(book-title)` from `fb2.js`;
    - **Same as source file**: the source `.fb2` / `.fb2.zip` name (extension
      stripped, FAT-safe, NFC, fallback to the title slug).
    If a file with the same name already exists (checked case-insensitively
    against `/api/files` and tracks the batch), a suffix ` (2)`, ` (3)`… is
    appended before `.epub` — like `reserveAvailableUploadFilename` in File
    Manager. Nothing is overwritten. With skip-existing enabled
    (default), the target name is checked against `/api/files` before
    converting/uploading (the job action checks `skipExisting: true` by
    default; pass `skipExisting: false` to create a suffixed copy). The job
    action accepts `nameMode` (`title-author` | `title` | `source`;
    `keepName: true` is treated as `source`), `splitLargeChapters` (default
    off; don't add a TOC toggle — the nested TOC is always full), `maxChapterKb`
    (default 100; UI options 30/100/350) and the same
    optimizer options as the UI: `quality` (1–100), `device`, `autoCrop`,
    `overlap` (0–50), `handedness` (`left` | `right`), `imageMode` (`none` |
    `hsplit` | `vsplit` | `rotate` | `landscape-rotate`). The action result is
    `{ ok: true, skipped: boolean }` to stay within the 192-byte queue limit.

## Known limitations

- The device web server must be active (File Transfer / STA Wi-Fi) and the
  hosting page open in the browser while conversion/batch runs.
- The whole file is held in browser memory; 10–20 MB is fine.
- The optimizer relies on internal `FilesPage.html` names (not a public
  contract). If the firmware renames them or the device is unknown, the
  optimizer fails with a warning in the status and the unoptimized EPUB is
  still uploaded (uncheck "Optimize for the reader screen (recommended)" to
  skip the step without a warning).
- Image optimization on a phone for large books can take a noticeable time;
  graphics are processed on canvas, so a full browser is required.
- Footnotes work where the FB2 has correct `id` anchors; notes bodies
  `notes`, `comments` and `footnotes` are supported. Complex styles and
  attachments are handled on an as-needed basis.
- Every chapter/subchapter file and every split part is a separate spine item,
  so CrossPoint starts it on a new page. A parent section that has only a title
  and subsections keeps its own title page file with its heading.

## Installation

Manual (SD card): copy the **contents** of `fb2-to-epub.crosspoint-plugin/`
into one of the supported plugin folders — `/.crosspoint/plugins/fb2-to-epub/`,
`/plugins/fb2-to-epub/` or `/.plugins/fb2-to-epub/` (folder name must equal
`name` in the manifest). Then enable **Settings → Connectivity → Plugins**.
The plugin appears at `http://crosspoint.local/plugins`.

Plugin Hub: the repository follows the automatic-discovery contract — public
repo, GitHub topic `crosspoint-plugin`, exactly one direct-child
`<plugin-id>.crosspoint-plugin/` payload folder whose stem matches
`manifest.json -> name`, explicit `files`, and a non-draft, non-prerelease
Release whose tag matches the manifest version (`v0.9.7`). Plugin Hub reads
the payload from the Release tag, so publish a new version + Release for every
runtime change.

## Development & checks

API reference: browser host — `src/network/html/js/plugin-host.js`, plugin
contract — `docs/sd-plugins.md`, endpoints — `docs/webserver-endpoints.md`, the
optimizer — `src/network/html/js/epub-optimizer.js` and its call in
`src/network/html/FilesPage.html` of the
[crosspoint-reader repository](https://github.com/crosspoint-reader/crosspoint-reader).

```bash
node --check fb2-to-epub.crosspoint-plugin/plugin.js
node --check fb2-to-epub.crosspoint-plugin/fb2.js
```

`npm test` (or `node tests/run-all.mjs`) runs 17 Node test files (deps:
`jszip`, `@xmldom/xmldom`, `iconv-lite`): annotation, styles, `cover.xhtml`,
spine/guide, footnotes (notes/comments/footnotes), images, tables, poems,
epigraph/cite nesting, `empty-line`, full nested TOC and separate subsection
XHTML without splitting, optional leaf-block chapter splitting independent of
the TOC, skip-existing metadata
check, optimizer fallback, state/localStorage, P2 edge cases, job API,
manifest `files` check, the review regression suite, the heavy-book test
(`andzhej_sapkovskij-bashnya_lastochki-61f1af9139c99.fb2.zip`) and the
optional LOTR test; both books are skipped when absent. GitHub Actions run
syntax checks and the suite on push/PR.