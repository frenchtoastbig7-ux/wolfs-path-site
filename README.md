# Wolf's Path website

The fan website version of Wolf's Path, an unofficial companion guide. It is a plain static site: HTML, CSS and
JavaScript modules, no build step, no frameworks, no CDNs, no analytics. The only outside requests are the source
links inside guide pages, which the reader chooses to open.

## What is here

- `index.html`, `css/style.css`, `icon.svg`: the page and its look.
- `js/app.js`: routes (`#/now`, `#/story`, `#/explore/<kind>`, `#/entry/<id>`, `#/choices`, `#/maps`, `#/maps/<map>`, `#/settings`) and views.
- `js/store.js`: the one playthrough kept in `localStorage` (ticks, logged choices, build, expansions, spoiler setting). Works without storage, but then nothing is kept after the page closes.
- `js/markdown.js`: the small Markdown renderer for guide pages (escapes everything first).
- `js/maps.js`: the painted world map and the ink-on-parchment region maps, drawn on a canvas.
- `sw.js`: a service worker that keeps the site readable offline after the first visit.
- `data/`: the guide content (generated, see below).

## Building the data

`data/` is generated from the guide content, which lives in the Wolf's Path app repository (private). With this
repository checked out next to it as `wolfs-path-site`, run from the app repository's root:

```
python3 tools/build_maps.py   # content/maps/region_maps.json -> app AtlasData.kt and ../wolfs-path-site/data/maps.json
python3 tools/build_web.py    # app/src/main/assets/content/{pack,choices,achievements}.json -> ../wolfs-path-site/data/
```

Set `WOLFS_PATH_SITE` to use a checkout somewhere else. `build_web.py` copies the app's content pack as is and only
checks that `data/maps.json` exists. Run it again whenever the content pack changes. When you change any file the
site serves, bump `CACHE` in `sw.js` so returning readers pick up the new version.

## Running it locally

```
python3 -m http.server 8000
```

Then open http://localhost:8000/. Opening `index.html` straight from disk does not work, because browsers block
module scripts and data files on `file://` pages.

## Hosting

Not set up yet: this repository is public, but no site is published from it. Before hosting (for example GitHub
Pages from `main`):

- The domain must not contain CD PROJEKT game or company names (CD PROJEKT RED's fan content guidelines).
- Donations may be reasonable and optional; no paywalls.
- Keep the footer disclaimer on every page and keep game art out.

## Licence

Apache License 2.0, © 2026 Sovereign Edge Inc. See LICENSE and NOTICE.
