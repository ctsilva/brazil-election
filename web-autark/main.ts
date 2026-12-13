/**
 * Brazil 2026 presidential election: an example of the Autark toolkit.
 *
 *  - autk-map   draws the places (5,572 municipalities or 27 states) on the GPU (WebGPU)
 *               and handles picking.
 *  - autk-plot  draws a histogram and a scatterplot (D3) that are linked to the map.
 *
 * Three settings drive the page: the LEVEL (municipalities or states), the VIEW (margin of
 * the vote, or its shift between the rounds) and the ROUND. Data prep lives in data.ts.
 *
 * Linking works by selection: every view speaks in "feature ids" (the index of a place in the
 * GeoJSON). Clicking the map or brushing a plot produces a list of ids, and we hand that list
 * to every other view.
 */
import { ColorMapDomainStrategy, ColorMapInterpolator, reprojectBounds } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent, PlotStyle } from '@urban-toolkit/autk-plot';
import { bindQuery, choice, choices, linkedSelection, segmented } from '@urban-toolkit/autk-ui';
import type { Feature, Position } from 'geojson';
import { applyRound, loadElectionData, type Level, type Place, type Places, type Round } from './data';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

type View = 'margin' | 'shift';

/** Everything that differs between the two views: map layer, plots and texts. */
interface ViewConfig {
  label: string;
  /** autk-map shows the layer id as the legend title, so the id doubles as the legend text. */
  layerId: string;
  /** Property the map colors by, and |value| at or above which the color is full strength. */
  property: string;
  cap: number;
  /** Diverging color scheme, for the map and the plots. */
  scheme: 'DIV_RED_BLUE' | 'DIV_PR_GN';
  histogram: { attribute: string; axisLabel: string; heading: string; hint: string };
  scatter: {
    axes: [string, string]; axisLabels: [string, string]; colorAttribute: string;
    /** d3 format for the x and y ticks. */
    tickFormats: [string, string];
    heading: string; hint: string;
  };
  /** Columns are [property, header]. Sorted by `sortBy` at first; clicking a header re-sorts. */
  table: { columns: [string, string][]; sortBy: string; direction: 'asc' | 'desc'; heading: string; hint: string };
}

const VIEWS: Record<View, ViewConfig> = {
  margin: {
    label: 'Margin',
    layerId: 'Margin (red = Lula, blue = Flávio)',
    property: 'properties.margin',
    cap: 0.5,
    scheme: 'DIV_RED_BLUE',   // red = Lula (PT), blue = Flávio
    // marginPoints (-100..100) instead of margin (-1..1): the histogram's bin labels are
    // SI-formatted (e.g. "-1.0"), which would make bins of a -1..1 range look identical.
    histogram: {
      attribute: 'marginPoints', axisLabel: 'Margin, Flávio − Lula (points)',
      heading: 'How lopsided was each place?',
      hint: 'Drag across the bars to select places by margin.',
    },
    scatter: {
      axes: ['margin', 'turnout'], axisLabels: ['Margin (Flávio − Lula)', 'Turnout'], colorAttribute: 'margin',
      tickFormats: ['.0%', '.0%'],
      heading: 'Margin vs. turnout',
      hint: 'Drag a box to select. Dots use the same colors as the map.',
    },
    table: {
      columns: [['name', 'Place'], ['subtitle', 'State / region'], ['marginPts', 'Margin (pts)'],
                ['turnoutPct', 'Turnout (%)'], ['validVotes', 'Valid votes']],
      sortBy: 'validVotes', direction: 'desc',
      heading: 'Places',
      hint: 'Click a row to select it, a header to sort. Negative margins favor Lula, positive Flávio.',
    },
  },
  shift: {
    label: 'Shift between rounds',
    layerId: 'Shift (purple = to Lula, green = to Flávio)',   // kept short: a 3-line legend title clips the ticks
    property: 'properties.shift',
    // Symmetric around 0 (white = no change). 97% of municipalities and every state moved toward
    // Lula, by about 4.5 points at the median, so the range is tight enough (8 points) for that
    // typical move to show as a clear mid-purple. A distinct palette keeps this view from being
    // read as "who won", which red/blue means in the margin view.
    cap: 0.08,
    scheme: 'DIV_PR_GN',
    histogram: {
      attribute: 'shiftPoints', axisLabel: 'Shift in margin (points)',
      heading: 'How much did each place move?',
      hint: 'Drag across the bars to select places by how far they moved.',
    },
    scatter: {
      // The shift itself on the y axis (not round 2's margin): a shift of a few points is invisible
      // against a -100..100 margin axis, whereas against zero it cleanly splits purple from green.
      axes: ['margin1', 'shift'], axisLabels: ['Round 1 margin (Flávio − Lula)', 'Shift in margin'], colorAttribute: 'shift',
      tickFormats: ['.0%', '+.0%'],
      heading: 'Shift vs. round 1 margin',
      hint: 'Above the 0% line: moved toward Flávio (green). Below: toward Lula (purple). Drag a box to select.',
    },
    table: {
      columns: [['name', 'Place'], ['subtitle', 'State / region'], ['shiftPts', 'Shift (pts)'],
                ['margin1Pts', 'Round 1 margin (pts)'], ['margin2Pts', 'Round 2 margin (pts)'], ['validVotes', 'Valid votes']],
      // Biggest moves toward Flávio first: these are the green places the map barely shows.
      sortBy: 'shiftPts', direction: 'desc',
      heading: 'Places, by shift',
      hint: 'Click a row to select it, a header to sort. Positive shifts moved toward Flávio, negative toward Lula.',
    },
  },
};

const LEVEL_LABELS: Record<Level, string> = { municipality: 'Municipalities', state: 'States' };
/** Gray copy of the map under the colored layer: shows the places that are not selected. */
const CONTEXT_LAYER_IDS: Record<Level, string> = { municipality: 'All municipalities', state: 'All states' };

const HIGHLIGHT = '#f2a900';   // selection color in the plots; the default light blue looks like Flávio's blue
const CAMERA_PADDING = 1.05;   // >1 leaves a border around what is shown
const PLOT_WIDTH = 416;        // fits the sidebar card
/** The files are in longitude/latitude; autk-map projects them into its workspace CRS. */
const DATA_CRS = 'EPSG:4326';
/**
 * Never frame less than this many degrees across (about 130 km): enough context around even a
 * single small municipality.
 */
const MIN_VIEW_DEGREES = 1.2;
const TABLE_UPDATE_DELAY_MS = 120;   // the table re-renders every row, so brushing must not drive it directly
const PLOT_NO_TITLE = ' ';     // autk-plot falls back to a default title for '' (the cards have headings)

const percent = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;
const points = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)} pts`;
const integer = (n: number) => n.toLocaleString('en-US');

// ---------------------------------------------------------------------------
// Page elements and error reporting (WebGPU failures are otherwise just a blank canvas)
// ---------------------------------------------------------------------------

const canvas = document.querySelector('canvas')!;
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const controlsEl = $('#controls');
const detailsEl = $('#details');
const histogramEl = $('#histogram');
const scatterEl = $('#scatter');
const tableEl = $('#table');

const warn = (msg: string) => detailsEl.insertAdjacentHTML('beforeend', `<p class="hint">⚠ ${msg}</p>`);
window.addEventListener('error', e => warn(e.message));
window.addEventListener('unhandledrejection', e => warn(e.reason?.message ?? String(e.reason)));
if (!('gpu' in navigator)) warn('WebGPU is not available in this browser (try a recent Chrome or Edge).');

// autk-plot paints selected marks with one flat highlight color. The map's own highlight color
// is set to the same one once the map exists (see below).
PlotStyle.setHighlightColor(HIGHLIGHT);

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

/** Ids of the map layers currently installed (empty before the first call to addLayers). */
const layers = { context: '', colored: '' };

/**
 * Installs the stack of two polygon layers built from the same collection:
 *  - a plain gray context layer underneath, which is the one the user picks from, and
 *  - the colored layer on top, painted by the current view's property.
 *
 * autk-map's built-in selection highlight repaints selected features in one flat color, which
 * would hide the red/blue we want to keep. Instead, a selection hides every *unselected*
 * feature of the colored layer (see showSelection): selected places keep their colors and the
 * rest fall back to the gray layer. Layers draw in the order they are added.
 *
 * @param which `both` replaces the whole stack (new level), `colored` only the top layer (new view).
 */
function addLayers(map: AutkMap, places: Places, level: Level, view: View, which: 'both' | 'colored'): void {
  if (which === 'both') {
    if (layers.context) map.removeLayer(layers.context);
    if (layers.colored) map.removeLayer(layers.colored);
    layers.colored = '';
    layers.context = CONTEXT_LAYER_IDS[level];
    map.loadCollection(layers.context, { collection: places, sourceCrs: DATA_CRS, type: 'polygons' });
    // Clicks select from one layer at a time. It has to be the gray layer: features hidden
    // from the colored layer could no longer be picked from it.
    map.updateRenderInfo(layers.context, { renderInfo: { isClick: true } });
  } else if (layers.colored) {
    map.removeLayer(layers.colored);
  }

  const config = VIEWS[view];
  layers.colored = config.layerId;
  map.loadCollection(layers.colored, { collection: places, sourceCrs: DATA_CRS, type: 'polygons' });

  // Diverging scale with a fixed, symmetric domain so that 0 is always the midpoint color.
  // Margin view: red is the negative end (Lula, PT's color), blue the positive end (Flávio).
  // Shift view: purple is negative (toward Lula), green positive (toward Flávio).
  map.updateColorMap(layers.colored, {
    colorMap: {
      interpolator: ColorMapInterpolator[config.scheme],
      domainSpec: { type: ColorMapDomainStrategy.USER, params: [-config.cap, config.cap] },
    },
  });

  // isColorMap: without it the layer is drawn in plain gray and the colormap is ignored.
  map.updateRenderInfo(layers.colored, { renderInfo: { isColorMap: true } });

  bindColors(map, places, view);
}

/** (Re)binds the values the colormap reads, by property path. Call again after the data changes. */
function bindColors(map: AutkMap, places: Places, view: View): void {
  map.updateThematic(layers.colored, { collection: places, property: VIEWS[view].property });
}

/**
 * Shows `selection` on the map: only those places stay colored, the rest turn gray.
 * An empty selection shows everything in color.
 */
function showSelection(map: AutkMap, places: Places, selection: number[]): void {
  const selected = new Set(selection);
  // setSkipped replaces the hidden set; an empty list shows every feature.
  const unselected = selection.length ? places.features.map((_, id) => id).filter(id => !selected.has(id)) : [];
  map.setSkipped(layers.colored, unselected);
}

/** Visits every [lon, lat] position of a (possibly nested) GeoJSON coordinates array. */
function forEachPosition(coords: unknown, fn: (p: Position) => void): void {
  if (typeof (coords as number[])[0] === 'number') fn(coords as Position);
  else (coords as unknown[]).forEach(c => forEachPosition(c, fn));
}

/**
 * Frames `features`, looking straight down, with a small border around them.
 *
 * autk-map's default camera is for city-scale data, so the view is always set from the extent of
 * what should be shown. The extent is found in longitude/latitude and converted to the map's
 * workspace CRS, which is what `fitBounds` takes.
 */
function fitCamera(map: AutkMap, features: Feature[]): void {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const f of features) {
    forEachPosition((f.geometry as { coordinates: unknown }).coordinates, ([x, y]) => {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    });
  }
  if (minX > maxX) return;
  const halfX = Math.max((maxX - minX) * CAMERA_PADDING, MIN_VIEW_DEGREES) / 2;
  const halfY = Math.max((maxY - minY) * CAMERA_PADDING, MIN_VIEW_DEGREES) / 2;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  map.fitBounds(reprojectBounds([cx - halfX, cy - halfY, cx + halfX, cy + halfY], DATA_CRS, map.workspaceCrs));
}

// ---------------------------------------------------------------------------
// Plots
// ---------------------------------------------------------------------------

interface Plots { histogram: AutkPlot; scatter: AutkPlot; table: AutkPlot }

/**
 * Creates both plots for `view` from the current properties of `places`.
 * autk-plot copies the properties when it is created, so we rebuild the plots
 * whenever the data or the view changes.
 */
function createPlots(places: Places, view: View): Plots {
  const { histogram: h, scatter: s, table: t, cap, scheme } = VIEWS[view];
  histogramEl.replaceChildren();
  scatterEl.replaceChildren();
  tableEl.replaceChildren();

  // Histogram: count of places per bin. Brushing along the x axis selects every place in the
  // brushed bins.
  const histogram = new AutkPlot(histogramEl, {
    type: 'barchart',
    collection: places,
    attributes: { axis: [h.attribute, '@transform'] },
    labels: { axis: [h.axisLabel, 'Places'], title: PLOT_NO_TITLE },
    transform: { preset: 'binning-1d', options: { bins: 10 } },
    // Counts: autk-plot's default '~s' format would print 0.5 as "500m" when there are few places.
    ticks: { x: { format: '~s' }, y: { format: ',.1~f' } },
    margins: { left: 50, right: 12, top: 10, bottom: 100 },
    width: PLOT_WIDTH,
    height: 240,
    events: [PlotEvent.BRUSH_X],
  });

  // Scatterplot, dots colored like the map. Brushing draws a box.
  const scatter = new AutkPlot(scatterEl, {
    type: 'scatterplot',
    collection: places,
    attributes: { axis: s.axes, color: s.colorAttribute },
    labels: { axis: s.axisLabels, title: PLOT_NO_TITLE },
    ticks: { x: { format: s.tickFormats[0] }, y: { format: s.tickFormats[1] } },
    style: { colorMap: { interpolator: ColorMapInterpolator[scheme], domainSpec: { type: ColorMapDomainStrategy.USER, params: [-cap, cap] } } },
    margins: { left: 50, right: 12, top: 10, bottom: 44 },
    width: PLOT_WIDTH,
    height: 240,
    events: [PlotEvent.BRUSH],
  });

  // Table of all places: sortable, selected rows pinned to the top, clicking a row selects it.
  const table = new AutkPlot(tableEl, {
    type: 'table',
    collection: places,
    attributes: { axis: t.columns.map(([property]) => property) },
    labels: { axis: t.columns.map(([, header]) => header), title: PLOT_NO_TITLE },
    transform: { preset: 'sort', options: { column: t.sortBy, direction: t.direction } },
    events: [PlotEvent.CLICK],
  });

  return { histogram, scatter, table };
}

// ---------------------------------------------------------------------------
// Details panel: one place, or a summary of a selection
// ---------------------------------------------------------------------------

/** A red/blue bar showing Lula's and Flávio's share of the valid votes. */
const shareBar = (lula: number, flavio: number) => `
  <div class="bar"><i class="lula" style="width:${lula * 100}%"></i><i class="flavio" style="width:${flavio * 100}%"></i></div>
  <div class="row"><span class="lula">Lula ${percent(lula)}</span><span class="flavio">Flávio ${percent(flavio)}</span></div>`;

const ACTIONS = `<div class="actions">
  <button type="button" class="link" data-zoom>Zoom to selection</button>
  <button type="button" class="link" data-clear>Clear selection</button></div>`;

function renderDetails(places: Places, level: Level, view: View, selection: number[]): void {
  const picked = selection.map(id => places.features[id]).filter((p): p is Place => !!p);
  const noun = (n: number) => level === 'state' ? (n === 1 ? 'state' : 'states') : (n === 1 ? 'municipality' : 'municipalities');

  if (picked.length === 0) {
    detailsEl.innerHTML = `<h2>Nothing selected</h2>
      <p class="hint">Double-click a ${noun(1)} on the map (drag to pan, scroll to zoom), or brush one of the plots below.</p>`;
    return;
  }

  if (picked.length === 1) {
    const p = picked[0].properties;
    detailsEl.innerHTML = `
      <div class="head"><h2>${p.name}</h2>${ACTIONS}</div>
      <div class="sub">${p.subtitle}</div>
      ${shareBar(p.lulaShare, p.flavioShare)}
      <div class="stats">
        <span>Valid votes</span><b>${integer(p.validVotes)}</b>
        <span>Turnout</span><b>${percent(p.turnout)}</b>
        ${view === 'shift' ? `<span>Shift, round 1 to 2</span><b>${points(p.shift)}</b>` : ''}
      </div>`;
    return;
  }

  // Several places: total the votes and count who won where.
  const lulaVotes = picked.reduce((s, p) => s + p.properties.lulaShare * p.properties.validVotes, 0);
  const flavioVotes = picked.reduce((s, p) => s + p.properties.flavioShare * p.properties.validVotes, 0);
  const valid = picked.reduce((s, p) => s + p.properties.validVotes, 0);
  const lulaWon = picked.filter(p => p.properties.margin < 0).length;
  detailsEl.innerHTML = `
    <div class="head"><h2>${integer(picked.length)} ${noun(picked.length)}</h2>${ACTIONS}</div>
    <div class="sub">combined votes of the selection</div>
    ${shareBar(valid ? lulaVotes / valid : 0, valid ? flavioVotes / valid : 0)}
    <div class="stats">
      <span>Valid votes</span><b>${integer(valid)}</b>
      <span>Won by Lula</span><b>${integer(lulaWon)}</b>
      <span>Won by Flávio</span><b>${integer(picked.length - lulaWon)}</b>
    </div>`;
}

// ---------------------------------------------------------------------------
// Main: state, wiring and controls
// ---------------------------------------------------------------------------

const requestedRound = choice(['1', '2'], '2').parse(new URLSearchParams(location.search).get('round'));
const data = await loadElectionData(requestedRound);
if (!data.rounds.length) throw new Error('No election rounds are available.');

const map = new AutkMap(canvas);
await map.init();
map.style.setHighlightColor(HIGHLIGHT);

const views: View[] = data.rounds.length > 1 ? ['margin', 'shift'] : ['margin'];
const settings = choices({
  level: choice(['municipality', 'state'], 'municipality'),
  view: choice(views, 'margin'),
  round: choice(data.rounds, data.rounds.includes('2') ? '2' : data.rounds[0]),
});
bindQuery(settings);
const initial = settings.value;

function setRound(round: Round): void {
  for (const level of ['municipality', 'state'] as const) applyRound(data.places[level], level, round);
}
if (initial.round !== requestedRound) setRound(initial.round);
let places = data.places[initial.level];
addLayers(map, places, initial.level, initial.view, 'both');
fitCamera(map, places.features);

let plots = createPlots(places, initial.view);

/**
 * Shows `selection` in the table after a short pause. The table re-renders all of its rows, which
 * is too slow to do on every mouse move while the user drags a brush; only the last call counts.
 */
let tableTimer: number | undefined;
function showInTable(selection: number[]): void {
  const table = plots.table;   // the plots may be rebuilt before the timer fires
  clearTimeout(tableTimer);
  tableTimer = window.setTimeout(() => table.setSelection(selection), TABLE_UPDATE_DELAY_MS);
}

const selection = linkedSelection({
  // A plot took over, so remove the map's own pick highlight from the gray layer.
  map: () => map.setSelection(layers.context, []),
  histogram: ids => plots.histogram.setSelection(ids),
  scatter: ids => plots.scatter.setSelection(ids),
  table: showInTable,
}, ids => {
  showSelection(map, places, ids);
  renderDetails(places, settings.value.level, settings.value.view, ids);
});

function zoomToSelection(): void {
  const selected = selection.value.map(id => places.features[id]).filter(Boolean);
  if (selected.length) fitCamera(map, selected);
}

function clearSelection(): void {
  selection.publish([]);
}

/** Plot events are registered per plot instance, so this runs again whenever we rebuild them. */
function listenToPlots(): void {
  plots.histogram.events.on(PlotEvent.BRUSH_X, e => selection.publish(e.selection, 'histogram'));
  plots.scatter.events.on(PlotEvent.BRUSH, e => selection.publish(e.selection, 'scatter'));
  plots.table.events.on(PlotEvent.CLICK, e => {
    clearTimeout(tableTimer);
    selection.publish(e.selection, 'table');
  });
}
listenToPlots();
map.events.on(MapEvent.CLICK, e => selection.publish(e.selection, 'map'));
detailsEl.addEventListener('click', e => {
  const target = e.target as HTMLElement;
  if (target.closest('[data-clear]')) clearSelection();
  if (target.closest('[data-zoom]')) zoomToSelection();
});
$('#reset-view').addEventListener('click', () => fitCamera(map, places.features));
document.addEventListener('keydown', e => { if (e.key === 'Escape') clearSelection(); });

const levelControl = segmented(settings, 'level', {
  label: 'Level', text: level => LEVEL_LABELS[level], className: 'seg',
});
const viewControl = segmented(settings, 'view', {
  label: 'View', text: view => VIEWS[view].label, className: 'seg',
});
const roundControl = segmented(settings, 'round', {
  label: 'Election round', text: round => `Round ${round}`, className: 'seg',
});
controlsEl.append(levelControl.element, viewControl.element);
function showRoundControl(view: View): void {
  if (view === 'shift') roundControl.element.remove();
  else if (!roundControl.element.isConnected) controlsEl.append(roundControl.element);
}

settings.onChange(({ level, view, round }, previous) => {
  if (round !== previous.round) setRound(round);
  places = data.places[level];
  if (level !== previous.level) addLayers(map, places, level, view, 'both');
  else if (view !== previous.view) addLayers(map, places, level, view, 'colored');
  else bindColors(map, places, view);

  clearTimeout(tableTimer);
  for (const plot of Object.values(plots)) plot.destroy();
  plots = createPlots(places, view);
  listenToPlots();
  syncHeadings(view);
  showRoundControl(view);
  clearSelection();
});

/** The card headings follow the view. */
function syncHeadings(view: View): void {
  const { histogram, scatter, table } = VIEWS[view];
  $('#histogram-heading').textContent = histogram.heading;
  $('#histogram-hint').textContent = histogram.hint;
  $('#scatter-heading').textContent = scatter.heading;
  $('#scatter-hint').textContent = scatter.hint;
  $('#table-heading').textContent = table.heading;
  $('#table-hint').textContent = table.hint;
}

syncHeadings(initial.view);
showRoundControl(initial.view);
renderDetails(places, initial.level, initial.view, []);
map.draw();
