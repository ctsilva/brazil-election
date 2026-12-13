# Brazil 2026 election with Autark

An interactive example of the [Autark](https://autarkjs.org/) toolkit on the same data as the D3
pages in `../web`. A WebGPU map (`autk-map`) is linked to two plots (`autk-plot`): selecting
places in any of them selects them in all of them.

    cd web-autark
    npm install
    npm run dev          # http://localhost:5173 (the port Vite prints)

You need a browser with WebGPU (a recent Chrome or Edge). If it is missing, the page says so in
the details panel instead of showing a blank map.

The data is shared with the D3 version: `public/data` is a symlink to `../web/data`. After new TSE
data, re-run the notebook as described in the top-level README; nothing changes here.

## What it shows

Three selectors at the top of the sidebar:

- **Level**: municipalities (5,572) or states (27).
- **View**: *Margin* (Flávio minus Lula, as a share of valid votes) or *Shift between rounds*
  (round 2 margin minus round 1 margin), on a purple-green scale around zero. Nearly every place
  moved toward Lula, so most of the map is purple and green is rare.
- **Round**: 1 or 2 (margin view only).

The selection survives none of these changes (it is cleared), but the three settings are kept in
the address bar, e.g. `?level=state&view=shift&round=1`, so a link opens exactly that view.

Red is Lula (PT's color), blue is Flávio. Below the selectors: a details panel, a histogram, a
scatterplot (margin vs. turnout, or, in the shift view, shift vs. round 1 margin: above the 0% line a place moved toward Flávio, below it toward Lula), and a sortable table of every place.

Interaction:

| Do this | To get this |
| --- | --- |
| Double-click a place on the map | Select it (each double-click adds to the selection) |
| Drag across the histogram bars, or drag a box in the scatterplot | Select every place in the brushed range |
| Drag / scroll on the map | Pan / zoom |
| Click a table row | Select that place (selected rows move to the top; click a header to sort) |
| `Zoom to selection` (details panel) | Fly the camera to the selected places |
| `Reset view` (top right of the map) | Back to the whole country |
| `Clear selection` or `Esc` | Empty the selection |

## Files

| File | Role |
| --- | --- |
| `data.ts` | Loads `web/data`, turns each geography into one GeoJSON collection whose feature properties are the numbers we plot (margin, shares, turnout, shift). The only code that knows the shape of `results.json`. |
| `data-db.ts` | Alternative to `data.ts` with the same exports, where the metrics are computed by `autk-db` (DuckDB in the browser) with one SQL query. Not used by default: see below. |
| `main.ts` | The page: map layers, plots, details panel, selection linking, controls. |
| `index.html`, `style.css` | Layout and styling. |

## How the linking works

Every view speaks in feature ids (the index of a place in the GeoJSON). A map pick or a plot brush
produces a list of ids. In `main.ts`, `linkedSelection` sends them to the other views. The
page supplies the map styling, table delay and election details. The same UI package supplies the
three segmented controls and restores their values together from a shared link.

The prototype of `@urban-toolkit/autk-ui` lives in the sibling `autark-ui` repository. A packed
copy in `vendor/` lets this app install from its own checkout.

## Autark notes

The page runs on Autark 5 (`5.0.0-rc.3`; the packages are pinned in `package.json`). Things that
cost time to find out, kept here so they do not again:

- **Layer types.** `loadCollection` takes `'polygons'` for generic polygons. Other values
  (`'buildings'`, `'roads'`, ...) are OSM-style layers.
- **Colors need two calls plus a flag.** `updateColorMap` and `updateThematic` set up the colors,
  but nothing shows until `updateRenderInfo(id, { renderInfo: { isColorMap: true } })`.
- **Say what CRS the data is in.** The files are longitude/latitude, so every `loadCollection`
  passes `sourceCrs: 'EPSG:4326'` and autk-map projects them into its workspace CRS (EPSG:3395
  unless the map is created with another).
- **The default camera is for city-scale data.** For a country that is a speck, so `fitCamera()`
  frames the data with `map.fitBounds()`. `fitBounds` takes a rectangle in the workspace CRS;
  `reprojectBounds()` from autk-core converts a longitude/latitude one.
- **Picking is a double-click**, on the one layer whose render info has `isClick`, and it
  accumulates: each pick adds to the selection the `MapEvent.CLICK` event reports.
- **Selection color.** Built-in highlighting repaints selected features in one flat color. To keep
  the red/blue, the map stacks a gray layer (the one you pick from) under the colored layer and
  hides the *unselected* features of the colored layer instead. `map.style.setHighlightColor` and
  `PlotStyle.setHighlightColor` change the flat color used elsewhere (the plots).
- **`setSkipped` replaces the hidden set**; an empty list shows every feature again.
  `setSelection(id, [])` clears a layer's pick highlight.
- **The layer id is the legend title.** Hence the long ids in `VIEWS`.
- **Plots copy their data when created**, so they are rebuilt whenever the data or view changes.
- **Plot options are grouped.** Tick formats go in `ticks: { x: { format }, y: { format } }` and
  the color scheme in `style: { colorMap }`. The color enums come from autk-core.
- **Plot axis titles are invisible without CSS.** d3 sets `fill="none"` on the axis group and the
  titles inherit it; `style.css` gives `.axis-label` its own fill.
- **Histogram bin labels are SI-formatted**, so a -1..1 range gives identical labels (and merged
  bars). The histograms use percentage points (`marginPoints`, `shiftPoints`) instead.
- **Plot titles** fall back to a default for an empty string; a single space hides them.

## Optional: computing the metrics with autk-db

`data-db.ts` produces exactly the same numbers as `data.ts` (checked place by place, both rounds,
both levels). To use it, change the import in `main.ts` from `'./data'` to `'./data-db'`.

It is not the default because it is slower and heavier: about 2 s to start instead of 0.13 s, a
36 MB WebAssembly download, and `AutkDb.init()` always downloads DuckDB's spatial extension from
the internet, so the page would not work offline. `vite.config.ts` also keeps `autk-db` out of
Vite's dependency pre-bundling, which it requires: pre-bundling breaks the DuckDB worker paths
("error in duckdb worker"). Its CommonJS dependencies are listed there to be pre-bundled anyway.
