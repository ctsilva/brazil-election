# Brazil 2026 election maps

Static D3 maps (no build step). The data in `data/` is produced by
`notebooks/01-data-preparation.qmd`.

    cd web && python3 -m http.server 8765    # then open http://localhost:8765

- `winner.html`: choropleth by winner, shaded by margin (states or municipalities; `?level=muni`)
- `lead.html`: proportional circles sized by vote lead (`?level=state` for states)
- `cartogram.html`: one circle per state, area = votes cast
- `shift.html`: change in margin from round 1 to round 2 (states or municipalities; `?level=muni`)
- `results.html`: national results table, both rounds (candidates, valid votes, turnout, blank and null)
- `turnout.html`: turnout, abstention, or blank and null share, per round (`?metric=turnout|abstention|spoiled&level=muni`)

Rounds 1 and 2 are in `data/results.json`; the pages read the rounds present there,
so the round selector enables itself. After new TSE data, re-run the notebook.
