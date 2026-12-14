# Brazil 2026 Presidential Election: Data and Maps

Raw results from the TSE (Tribunal Superior Eleitoral) and boundaries from IBGE,
prepared with DuckDB and shown as interactive D3 maps in the style of the NYT
election maps, plus a linked-views version built with [Autark](https://autarkjs.org/)
(`web-autark/`).

**Status:** round 1 (4 October 2026) and round 2 (25 October) vote counts are
included, along with turnout, abstention and blank/null details for both rounds
(see [Round 2](#round-2)).

## The maps

All maps share one color convention: blue is Flávio Bolsonaro, red is Lula, and
gray means a near tie. Each has tooltips and a table view of the state results.

### Who won each place

Color shows the winner and shade shows the margin. Switch between states and
municipalities (`winner.html?level=muni`).

| States | Municipalities |
|---|---|
| ![Winner by state](docs/images/winner-states.png) | ![Winner by municipality](docs/images/winner-municipalities.png) |

### Where the votes are

Circle area is the number of votes a candidate led by, so sparsely populated
land no longer dominates the picture (`lead.html`, or `lead.html?level=state`).

| Municipalities | States |
|---|---|
| ![Size of lead by municipality](docs/images/lead-municipalities.png) | ![Size of lead by state](docs/images/lead-states.png) |

### Cartogram

One circle per state, with area proportional to votes cast, kept near its real
position (`cartogram.html`).

![Cartogram of votes cast by state](docs/images/cartogram.png)

### More pages

- `shift.html`: change in margin from round 1 to round 2 (states or municipalities; `?level=muni`)
- `turnout.html`: turnout, abstention, or blank and null share, per round
  (`?metric=turnout|abstention|spoiled&level=muni`)
- `results.html`: national results table for both rounds (candidates, valid votes,
  turnout, blank and null)

See [`web/README.md`](web/README.md) for the full list.

### Linked views with Autark

`web-autark/` shows the same data in a WebGPU map linked to a histogram, a scatterplot and a
table: selecting places in any of them selects them in all of them. See
[`web-autark/README.md`](web-autark/README.md).

## Run the maps

The D3 maps are static pages with no build step:

```sh
cd web
python3 -m http.server 8765    # then open http://localhost:8765
```

The Autark version needs Node and a browser with WebGPU (a recent Chrome or Edge):

```sh
cd web-autark
npm install
npm run dev          # then open the URL Vite prints
```

## Data needed to replicate the plots

The pages (D3 and Autark) load only three files from `web/data/` (about 6.4 MB, committed):

| File | Size | Used for |
|---|---|---|
| `results.json` | 1.4 MB | Votes per candidate for every municipality and state, per round, plus candidate names and turnout |
| `states.geojson` | 0.4 MB | State shapes: winner map, lead map, and the cartogram's background and circle positions |
| `municipalities.geojson` | 4.5 MB | Municipality shapes for the municipality views |

`web/data/` also holds `country.geojson` and `regions.geojson`, which no page loads.

To regenerate those files from scratch, the only inputs needed are:

| Source | File | Size | Provides |
|---|---|---|---|
| TSE | `votacao_secao_2026_BR.zip` | 154 MB | Presidential votes per voting section for every state and overseas, plus candidate names |
| TSE | `detalhe_votacao_munzona_2026.zip` | 3 MB | Registered voters and turnout by municipality and zone (turnout page only) |
| IBGE | `BR_UF_2022.zip` | 13 MB | State boundaries |
| IBGE | `BR_Municipios_2022.zip` | 194 MB | Municipality boundaries |

The notebook also downloads the TSE candidate file (`votacao_candidato_munzona_2026`), but
only to cross-check totals; the maps do not need it. The TSE state-level files (governor,
senator, deputies) contain no presidential votes and are not used at all.

## Repository layout

| Path | Contents |
|---|---|
| `notebooks/01-data-preparation.qmd` | The whole data pipeline, written as a worked example |
| `web/` | The D3 pages; `web/data/` holds the small files they load (committed) |
| `web-autark/` | The Autark version; `public/data` is a symlink to `web/data` |
| `docs/images/` | Screenshots used in this README |
| `PLAN.md` | Checklists of what is done and what remains |
| `raw/` | Downloads from the TSE and IBGE, about 30 GB (not committed) |
| `data/` | Parquet files and the DuckDB database (not committed) |

## Data preparation

The notebook `notebooks/01-data-preparation.qmd` records every step:

1. Download the TSE files (skipping any already up to date) and the IBGE boundary shapefiles.
2. Convert the `;`-delimited, latin-1 CSVs to Parquet with DuckDB.
3. Check that section-level totals match municipality-level totals.
4. Simplify the boundaries and export GeoJSON for the country, regions, states and municipalities.
5. Build a crosswalk between TSE and IBGE municipality codes (by name, plus 14 manual overrides).
6. Export `web/data/results.json` for the maps.

Setup uses [uv](https://docs.astral.sh/uv/) and [Quarto](https://quarto.org/):

```sh
uv sync
uv run quarto render notebooks/01-data-preparation.qmd
```

The first run downloads about 800 MB of national files (see
[Data needed to replicate the plots](#data-needed-to-replicate-the-plots) for the
minimum). State-level files are not fetched by the notebook.

## Data sources

- **Votes:** TSE open data, <https://dadosabertos.tse.jus.br/dataset/resultados-2026>
  (file layout: the TSE EA20 unified results specification)
- **Boundaries:** IBGE territorial grid 2022 (`municipio_2022`), <https://geoftp.ibge.gov.br>

## Known gaps

- **Boa Esperança do Norte (MT)** is a new municipality that is not in IBGE's 2022
  boundaries. Its votes count in state and national totals but it has no polygon on
  the municipality maps.
- **Overseas votes** have no boundary, so they appear as a separate circle.
- Boundaries are simplified one feature at a time, so tiny gaps can appear between neighbours.
- Dark mode and narrow (phone) layouts have not been checked.

## Round 2

The TSE re-publishes its files at the same URLs with `NR_TURNO` = 2 rows added.
`votacao_secao_2026_BR` had round 2 first (modified 26 Oct 17:42 GMT; 3,800,511
round 1 rows and 1,931,103 round 2 rows). The turnout (`detalhe_votacao_munzona`),
candidate and party municipality-zone files followed on 27 Oct and now include round 2.
The round 1 copies are kept in `raw/round1/`.

National round 2 totals from the section data: Lula 64,256,232, Flávio Bolsonaro
59,826,041, blank 1,430,496, null 2,723,305.

To refresh the data if the TSE re-publishes again, re-run the notebook (it downloads
changed zips and re-extracts any CSV older than its zip), then reload the maps: the
round selector reads the rounds present in `web/data/results.json`.

## License

The code is under the [MIT License](LICENSE). The election data comes from the TSE and the
boundaries from IBGE, both Brazilian public open data; see [Data sources](#data-sources).
