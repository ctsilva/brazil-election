import { load, header, summarize, marginColor, candColor, css, fmt, pct, rowsFor,
         showTip, hideTip, roundControl, renderSummary, stateTable, onSchemeChange } from "./common.js";

const data = await load();
header("winner.html", "Who won each place",
  `Color shows the winner. The darker the shade, the bigger the margin between ${data.cand.get(22).short} and ${data.cand.get(13).short}.`);
const W = 700, H = 700;
const svg = d3.select("#map").attr("viewBox", `0 0 ${W} ${H}`);
const proj = d3.geoMercator().fitExtent([[10, 10], [W - 10, H - 10]], data.states);
const path = d3.geoPath(proj);

let level = new URLSearchParams(location.search).get("level") === "muni" ? "muni" : "state";
const getTurno = roundControl(data.res.turnos, render);

const seg = d3.select("#filters").append("div").attr("class", "seg").attr("role", "group").attr("aria-label", "Level");
const LEVELS = [["state", "States"], ["muni", "Municipalities"]];
seg.selectAll("button").data(LEVELS).join("button").attr("type", "button").text(d => d[1])
  .on("click", (_, d) => { level = d[0]; syncSeg(); render(); });
const syncSeg = () => seg.selectAll("button").attr("aria-pressed", d => String(d[0] === level));
syncSeg();

const gRegions = svg.append("g");
const gLines = svg.append("path").attr("class", "state-lines");
const gOverseas = svg.append("g").attr("transform", `translate(70, ${H - 80})`);

function votesOf(feature, turno) {
  return level === "state"
    ? data.res.state[feature.properties.id]?.[turno]
    : data.res.muni[feature.properties.cd_ibge]?.t[turno];
}
function nameOf(f) {
  return level === "state" ? f.properties.name
    : `${f.properties.name} · ${f.properties.uf}`;
}

function render() {
  const turno = getTurno();
  const feats = level === "state" ? data.states.features : data.munis.features;
  gRegions.selectAll("path").data(feats, f => f.properties.cd_ibge ?? f.properties.id)
    .join("path")
    .attr("class", `region ${level}`).attr("d", path).attr("tabindex", level === "state" ? 0 : null)
    .attr("aria-label", f => nameOf(f))
    .attr("fill", f => { const v = votesOf(f, turno); return v ? marginColor(summarize(v).margin) : css("--hairline"); })
    .on("pointermove", (e, f) => hover(e, f, turno))
    .on("focus", (e, f) => hover({ clientX: e.target.getBoundingClientRect().x, clientY: e.target.getBoundingClientRect().y }, f, turno))
    .on("pointerleave blur", hideTip);
  gLines.attr("d", level === "muni" ? path(topoMesh()) : null);
  renderOverseas(turno);
  const nat = natTotals(turno);
  renderSummary(document.getElementById("summary"), `Brazil, round ${turno}`, summarize(nat), data.cand,
    "Overseas votes are included.");
  stateTable(document.getElementById("table"), data, turno);
  legend();
}

let mesh;
function topoMesh() {
  mesh ??= { type: "GeometryCollection", geometries: data.states.features.map(f => f.geometry) };
  return mesh;
}

function natTotals(turno) {
  const out = {};
  for (const v of Object.values(data.res.state))
    for (const [n, c] of Object.entries(v[turno] ?? {})) out[n] = (out[n] ?? 0) + c;
  return out;
}

function hover(e, f, turno) {
  const v = votesOf(f, turno);
  if (!v) return showTip(e, nameOf(f), [{ label: "no results", value: "—" }]);
  const s = summarize(v);
  showTip(e, nameOf(f), [
    ...rowsFor(s, data.cand).filter(r => r.pct >= 0.01).slice(0, 4).map(r => ({
      color: candColor(r.numero), value: pct(r.pct), label: `${r.cand.short} · ${fmt(r.votos)}` })),
    { label: s.leader ? `${data.cand.get(s.leader).short} leads by` : "tie", value: s.leader ? fmt(s.lead) : "" },
  ]);
}

function renderOverseas(turno) {
  const v = data.res.state.ZZ?.[turno];
  gOverseas.html("");
  if (!v) return;
  const s = summarize(v);
  gOverseas.append("circle").attr("r", 12).attr("fill", marginColor(s.margin))
    .attr("class", "region").attr("tabindex", 0).attr("aria-label", "Overseas")
    .on("pointermove", e => showTip(e, "Overseas", rowsFor(s, data.cand).filter(r => r.pct >= 0.01).slice(0, 4).map(r => ({
      color: candColor(r.numero), value: pct(r.pct), label: `${r.cand.short} · ${fmt(r.votos)}` }))))
    .on("pointerleave", hideTip);
  gOverseas.append("text").attr("x", 18).attr("y", 4).attr("font-size", 12).text("Overseas");
}

function legend() {
  const el = d3.select("#legend").html("");
  const stops = d3.range(-1, 1.001, 0.25);
  const m22 = data.cand.get(22).short, m13 = data.cand.get(13).short;
  el.append("span").text(`${m13} wins`);
  const bar = el.append("span").style("display", "inline-flex").style("gap", "2px");
  stops.forEach(s => bar.append("span").style("width", "22px").style("height", "10px")
    .style("background", marginColor(s * 0.5)).style("display", "inline-block"));
  el.append("span").text(`${m22} wins`);
  el.append("span").style("margin-left", "8px").text("Gray means a near tie; full color is a margin of 50 points or more.");
}

onSchemeChange(render);
render();
