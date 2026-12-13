import { load, header, summarize, css, fmt, pct, showTip, hideTip, onSchemeChange, roundControl } from "./common.js";

const data = await load();
header("turnout.html", "Turnout and spoiled ballots",
  "Share of registered voters who showed up, who stayed home, or who voted blank or null.");
const T = data.res.turnout;
if (!T) {
  d3.select("main").html("<p>Turnout data is not in results.json yet. Re-run the notebook.</p>");
  throw new Error("no turnout");
}
const W = 700, H = 700;
const svg = d3.select("#map").attr("viewBox", `0 0 ${W} ${H}`);
const path = d3.geoPath(d3.geoMercator().fitExtent([[10, 10], [W - 10, H - 10]], data.states));

const params = new URLSearchParams(location.search);
let level = params.get("level") === "muni" ? "muni" : "state";
const METRICS = {
  turnout: { label: "Turnout", note: "of registered voters" },
  abstention: { label: "Abstention", note: "of registered voters" },
  spoiled: { label: "Blank and null", note: "of votes cast" },
};
let metric = METRICS[params.get("metric")] ? params.get("metric") : "turnout";

const filters = d3.select("#filters");
const seg = (items, get, set, label) => {
  const g = filters.append("div").attr("class", "seg").attr("role", "group").attr("aria-label", label);
  g.selectAll("button").data(items).join("button").attr("type", "button").text(d => d[1])
    .on("click", (_, d) => { set(d[0]); sync(); render(); });
  const sync = () => g.selectAll("button").attr("aria-pressed", d => String(d[0] === get()));
  sync();
  return sync;
};
seg(Object.entries(METRICS).map(([k, v]) => [k, v.label]), () => metric, v => (metric = v), "Measure");
seg([["state", "States"], ["muni", "Municipalities"]], () => level, v => (level = v), "Level");
const turno = roundControl(data.res.turnos, () => render());

const gRegions = svg.append("g");
const gLines = svg.append("path").attr("class", "state-lines");
const gOverseas = svg.append("g").attr("transform", `translate(70, ${H - 80})`);

// [aptos, comparecimento] and the blank/null counts for a place and round, or null.
function statsOf(key, t, isState) {
  const tt = (isState ? T.state[key] : T.muni[key])?.[t];
  const votes = isState ? data.res.state[key]?.[t] : data.res.muni[key]?.t?.[t];
  if (!tt || !tt[0] || !votes) return null;
  const [aptos, comp] = tt;
  const blank = votes[95] ?? 0, nul = votes[96] ?? 0;
  return { aptos, comp, blank, nul, turnout: comp / aptos, abstention: 1 - comp / aptos,
           spoiled: comp ? (blank + nul) / comp : 0 };
}
const statsFor = (f, t) => level === "state" ? statsOf(f.properties.id, t, true) : statsOf(f.properties.cd_ibge, t, false);
const nameOf = f => level === "state" ? f.properties.name : `${f.properties.name} · ${f.properties.uf}`;

// One color scale per measure and level, shared by both rounds so they can be compared.
function scale() {
  const feats = level === "state" ? data.states.features : data.munis.features;
  const vals = data.res.turnos.flatMap(t => feats.map(f => statsFor(f, t)?.[metric])).filter(v => v != null);
  const [lo, hi] = [d3.quantile(vals.sort(d3.ascending), 0.02), d3.quantile(vals, 0.98)];
  const ramp = d3.interpolateRgb(css("--mid"), css("--c22"));
  const color = v => ramp(0.1 + 0.9 * Math.max(0, Math.min(1, (v - lo) / (hi - lo))));
  return { lo, hi, color };
}

function render() {
  const t = turno(), sc = scale();
  const feats = level === "state" ? data.states.features : data.munis.features;
  gRegions.selectAll("path").data(feats, f => f.properties.cd_ibge ?? f.properties.id)
    .join("path")
    .attr("class", `region ${level}`).attr("d", path).attr("tabindex", level === "state" ? 0 : null)
    .attr("aria-label", nameOf)
    .attr("fill", f => { const s = statsFor(f, t); return s ? sc.color(s[metric]) : css("--hairline"); })
    .on("pointermove", (e, f) => tipFor(e, nameOf(f), statsFor(f, turno())))
    .on("focus", e => { const r = e.target.getBoundingClientRect(); tipFor({ clientX: r.x, clientY: r.y }, nameOf(d3.select(e.target).datum()), statsFor(d3.select(e.target).datum(), turno())); })
    .on("pointerleave blur", hideTip);
  gLines.attr("d", level === "muni" ? path({ type: "GeometryCollection", geometries: data.states.features.map(f => f.geometry) }) : null);
  overseas(t, sc);
  summary(t);
  table(t);
  legend(sc);
  history.replaceState(null, "", `?metric=${metric}&level=${level}`);
}

function tipFor(e, title, s) {
  if (!s) return showTip(e, title, [{ label: "no results", value: "—" }]);
  showTip(e, title, [
    { value: pct(s.turnout), label: "turnout" },
    { value: pct(s.abstention), label: "abstention" },
    { value: pct(s.spoiled), label: "blank and null, of votes cast" },
    { value: fmt(s.aptos), label: "registered voters" },
  ]);
}

function overseas(t, sc) {
  const s = statsOf("ZZ", t, true);
  gOverseas.html("");
  if (!s) return;
  gOverseas.append("circle").attr("r", 12).attr("fill", sc.color(s[metric]))
    .attr("class", "region").attr("tabindex", 0).attr("aria-label", "Overseas")
    .on("pointermove", e => tipFor(e, "Overseas", s)).on("pointerleave", hideTip);
  gOverseas.append("text").attr("x", 18).attr("y", 4).attr("font-size", 12).text("Overseas");
}

function national(t) {
  const sum = k => d3.sum(Object.values(T.state), v => v[t]?.[k] ?? 0);
  const aptos = sum(0), comp = sum(1);
  const votes = Object.values(data.res.state).reduce((o, v) => {
    for (const [n, c] of Object.entries(v[t] ?? {})) o[n] = (o[n] ?? 0) + c; return o; }, {});
  const blank = votes[95] ?? 0, nul = votes[96] ?? 0;
  return { aptos, comp, blank, nul, turnout: comp / aptos, abstention: 1 - comp / aptos, spoiled: (blank + nul) / comp };
}

function summary(t) {
  const n = national(t);
  const el = d3.select("#summary").html("");
  el.append("h2").text(`Brazil, round ${t}`);
  const rows = el.append("div").attr("class", "rows");
  for (const [label, val] of [
    ["Registered voters", fmt(n.aptos)], ["Turnout", pct(n.turnout)], ["Abstention", pct(n.abstention)],
    ["Blank votes", fmt(n.blank)], ["Null votes", fmt(n.null ?? n.nul)],
    ["Blank and null", pct(n.spoiled)]]) {
    const row = rows.append("div").attr("class", "row").style("grid-template-columns", "1fr auto");
    row.append("span").text(label);
    row.append("span").attr("class", "pct").text(val);
  }
  el.append("p").attr("class", "note")
    .text("National figures include overseas voters. The color scale is the same for both rounds, so switching rounds shows the change.");
}

function table(t) {
  const tb = d3.select("#table").html("");
  tb.append("thead").append("tr").selectAll("th")
    .data(["State", "Registered", "Turnout", "Abstention", "Blank and null"]).join("th").text(d => d);
  const body = tb.append("tbody");
  for (const uf of Object.keys(T.state).sort()) {
    const s = statsOf(uf, t, true);
    if (!s) continue;
    const tr = body.append("tr");
    tr.append("td").text(uf);
    tr.append("td").text(fmt(s.aptos));
    tr.append("td").text(pct(s.turnout));
    tr.append("td").text(pct(s.abstention));
    tr.append("td").text(pct(s.spoiled));
  }
}

function legend(sc) {
  const el = d3.select("#legend").html("");
  el.append("span").text(pct(sc.lo));
  const bar = el.append("span").style("display", "inline-flex").style("gap", "2px");
  d3.range(0, 1.001, 0.25).forEach(u => bar.append("span").style("width", "22px").style("height", "10px")
    .style("background", sc.color(sc.lo + u * (sc.hi - sc.lo))).style("display", "inline-block"));
  el.append("span").text(pct(sc.hi));
  el.append("span").style("margin-left", "8px")
    .text(`${METRICS[metric].label}, ${METRICS[metric].note}. Scale spans the 2nd to 98th percentile.`);
}

onSchemeChange(render);
render();
