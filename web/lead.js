import { load, header, summarize, candColor, css, fmt, pct, rowsFor, showTip, hideTip,
         roundControl, renderSummary, stateTable, onSchemeChange } from "./common.js";

const data = await load();
const n22 = data.cand.get(22).short, n13 = data.cand.get(13).short;
header("lead.html", "Where the votes are",
  `Each circle is a place. Its area shows how many votes ${n22} or ${n13} won it by, so empty land stays empty.`);

const W = 700, H = 700, MAX_R = { state: 46, muni: 32 };
const svg = d3.select("#map").attr("viewBox", `0 0 ${W} ${H + 90}`);   // extra room below for the legend
const proj = d3.geoMercator().fitExtent([[10, 10], [W - 10, H - 10]], data.states);
const path = d3.geoPath(proj);

let level = new URLSearchParams(location.search).get("level") === "state" ? "state" : "muni";
const getTurno = roundControl(data.res.turnos, render);
const seg = d3.select("#filters").append("div").attr("class", "seg").attr("role", "group").attr("aria-label", "Level");
const LEVELS = [["muni", "Municipalities"], ["state", "States"]];
seg.selectAll("button").data(LEVELS).join("button").attr("type", "button").text(d => d[1])
  .on("click", (_, d) => { level = d[0]; syncSeg(); render(); });
const syncSeg = () => seg.selectAll("button").attr("aria-pressed", d => String(d[0] === level));
syncSeg();

// Base: states as quiet gray shapes so the circles carry the message.
svg.append("g").selectAll("path").data(data.states.features).join("path")
  .attr("d", path).attr("class", "base");
const gDots = svg.append("g");
const gLegend = svg.append("g").attr("transform", `translate(${W - 190}, ${H + 80})`);
const gOverseas = svg.append("g").attr("transform", `translate(70, ${H - 80})`);
const overlay = svg.append("rect").attr("width", W).attr("height", H + 90).attr("fill", "none")
  .style("pointer-events", "all");

let marks = [];

function build(turno) {
  const feats = level === "state" ? data.states.features : data.munis.features;
  return feats.map(f => {
    const v = level === "state" ? data.res.state[f.properties.id]?.[turno]
                                : data.res.muni[f.properties.cd_ibge]?.t[turno];
    if (!v) return null;
    const s = summarize(v);
    if (!s.leader) return null;
    const [x, y] = path.centroid(f);
    if (!isFinite(x)) return null;
    return { f, s, x, y, name: level === "state" ? f.properties.name : `${f.properties.name} · ${f.properties.uf}` };
  }).filter(Boolean);
}

function render() {
  const turno = getTurno();
  marks = build(turno);
  const maxLead = d3.max(marks, m => m.s.lead);
  const r = d3.scaleSqrt([0, maxLead], [0, MAX_R[level]]);
  marks.forEach(m => m.r = r(m.s.lead));
  const sorted = [...marks].sort((a, b) => b.r - a.r);   // big first, small on top

  gDots.selectAll("circle").data(sorted, m => m.f.properties.cd_ibge ?? m.f.properties.id)
    .join("circle").attr("cx", m => m.x).attr("cy", m => m.y).attr("r", m => m.r)
    .attr("fill", m => candColor(m.s.leader)).attr("fill-opacity", level === "state" ? 0.8 : 0.7)
    .attr("stroke", css("--surface")).attr("stroke-width", level === "state" ? 2 : 0.5);

  const del = d3.Delaunay.from(marks, m => m.x, m => m.y);
  overlay.on("pointermove", e => {
    const [px, py] = d3.pointer(e, svg.node());
    const i = del.find(px, py), m = marks[i];
    if (!m || Math.hypot(m.x - px, m.y - py) > Math.max(m.r, 14)) return hideTip();
    showTip(e, m.name, [
      { color: candColor(m.s.leader), value: fmt(m.s.lead), label: `vote lead for ${data.cand.get(m.s.leader).short}` },
      ...rowsFor(m.s, data.cand).filter(c => c.pct >= 0.01).slice(0, 3).map(c => ({
        color: candColor(c.numero), value: pct(c.pct), label: `${c.cand.short} · ${fmt(c.votos)}` })),
    ]);
  }).on("pointerleave", hideTip);

  legend(r, maxLead);
  renderOverseas(turno);

  const nat = {};
  for (const v of Object.values(data.res.state))
    for (const [n, c] of Object.entries(v[turno] ?? {})) nat[n] = (nat[n] ?? 0) + c;
  renderSummary(document.getElementById("summary"), `Brazil, round ${turno}`, summarize(nat), data.cand,
    `Circles show places won by ${n22} (${marks.filter(m => m.s.leader === 22).length}) or ${n13} (${marks.filter(m => m.s.leader === 13).length}).`);
  stateTable(document.getElementById("table"), data, turno);
}

function legend(r, maxLead) {
  gLegend.html("");
  const ticks = level === "state" ? [100000, 1000000, 3000000] : [1000, 10000, 100000];
  const use = ticks.filter(t => t <= maxLead);
  gLegend.selectAll("g").data(use).join("g").each(function (d, i) {
    const g = d3.select(this), rr = r(d);
    g.append("circle").attr("cx", 0).attr("cy", -rr).attr("r", rr).attr("fill", "none")
      .attr("stroke", css("--ink-3")).attr("stroke-width", 1);
    g.append("line").attr("x1", 0).attr("x2", 40 + i * 0).attr("y1", -2 * rr).attr("y2", -2 * rr)
      .attr("stroke", css("--ink-3")).attr("stroke-width", .5);
    g.append("text").attr("x", 44).attr("y", -2 * rr + 4).attr("font-size", 11).text(d3.format(",")(d));
  });
  gLegend.append("text").attr("x", 0).attr("y", 12).attr("font-size", 11).attr("text-anchor", "middle").text("Lead (votes)");
}

function renderOverseas(turno) {
  gOverseas.html("");
  const v = data.res.state.ZZ?.[turno];
  if (!v) return;
  const s = summarize(v);
  if (!s.leader) return;
  const maxLead = d3.max(marks, m => m.s.lead);
  const rr = d3.scaleSqrt([0, maxLead], [0, MAX_R[level]])(s.lead);
  gOverseas.append("circle").attr("r", rr).attr("fill", candColor(s.leader)).attr("fill-opacity", .8)
    .attr("stroke", css("--surface")).attr("stroke-width", 2).attr("tabindex", 0).attr("aria-label", "Overseas")
    .on("pointermove", e => showTip(e, "Overseas", [{ color: candColor(s.leader), value: fmt(s.lead),
      label: `vote lead for ${data.cand.get(s.leader).short}` }])).on("pointerleave", hideTip);
  gOverseas.append("text").attr("x", Math.max(rr, 12) + 6).attr("y", 4).attr("font-size", 12).text("Overseas");
}

onSchemeChange(render);
render();
