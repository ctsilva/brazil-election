import { load, header, summarize, marginColor, candColor, css, fmt, pct, rowsFor, showTip, hideTip,
         roundControl, renderSummary, stateTable, onSchemeChange } from "./common.js";

const data = await load();
const n22 = data.cand.get(22).short, n13 = data.cand.get(13).short;
header("cartogram.html", "Brazil by number of voters",
  `One circle per state, with area proportional to votes cast. Color shows the margin between ${n22} and ${n13}.`);

const W = 700, H = 700, MAX_R = 78;
const svg = d3.select("#map").attr("viewBox", `0 0 ${W} ${H}`);
const proj = d3.geoMercator().fitExtent([[10, 10], [W - 10, H - 10]], data.states);
const path = d3.geoPath(proj);
const getTurno = roundControl(data.res.turnos, render);

// Faint outline of the real geography, so each circle can be found.
svg.append("g").selectAll("path").data(data.states.features).join("path")
  .attr("d", path).attr("class", "base").style("opacity", .6);
const g = svg.append("g");
const gLegend = svg.append("g");

function nodesFor(turno) {
  const feat = new Map(data.states.features.map(f => [f.properties.id, f]));
  const nodes = [];
  for (const [uf, byTurno] of Object.entries(data.res.state)) {
    const v = byTurno[turno];
    if (!v) continue;
    const s = summarize(v);
    const f = feat.get(uf);
    const [x, y] = f ? path.centroid(f) : [90, H - 70];     // overseas has no shape
    nodes.push({ uf, name: f ? f.properties.name : "Overseas", s, x, y, hx: x, hy: y });
  }
  const r = d3.scaleSqrt([0, d3.max(nodes, n => n.s.total)], [0, MAX_R]);
  nodes.forEach(n => n.r = r(n.s.total));
  // Pull each circle toward its state's centroid and keep circles from overlapping.
  const sim = d3.forceSimulation(nodes)
    .force("x", d3.forceX(n => n.hx).strength(.12))
    .force("y", d3.forceY(n => n.hy).strength(.12))
    .force("collide", d3.forceCollide(n => n.r + 2).iterations(4))
    .stop();
  for (let i = 0; i < 400; i++) sim.tick();
  return { nodes, r };
}

function render() {
  const turno = getTurno();
  const { nodes, r } = nodesFor(turno);
  const sel = g.selectAll("g.node").data(nodes, n => n.uf).join(enter => {
    const e = enter.append("g").attr("class", "node").attr("tabindex", 0);
    e.append("circle"); e.append("text");
    return e;
  });
  sel.attr("aria-label", n => n.name).attr("transform", n => `translate(${n.x},${n.y})`);
  sel.select("circle").attr("r", n => n.r).attr("class", "region")
    .attr("fill", n => marginColor(n.s.margin)).attr("stroke-width", 2);
  sel.select("text").attr("text-anchor", "middle").attr("dy", "0.35em")
    .style("fill", n => Math.abs(n.s.margin) > .25 ? "#fff" : "var(--ink)")
    .style("font-weight", 600).style("font-size", n => Math.max(9, Math.min(15, n.r * .55)) + "px")
    .style("pointer-events", "none").text(n => n.r > 9 ? n.uf === "ZZ" ? "" : n.uf : "");
  g.selectAll("text.ov").data(nodes.filter(n => n.uf === "ZZ")).join("text").attr("class", "ov")
    .attr("x", n => n.x + n.r + 6).attr("y", n => n.y + 4).attr("font-size", 12).text("Overseas");
  sel.on("pointermove", (e, n) => tip(e, n)).on("focus", (e, n) => {
      const b = e.target.getBoundingClientRect(); tip({ clientX: b.x, clientY: b.y }, n); })
    .on("pointerleave blur", hideTip);

  const nat = {};
  for (const v of Object.values(data.res.state))
    for (const [k, c] of Object.entries(v[turno] ?? {})) nat[k] = (nat[k] ?? 0) + c;
  renderSummary(document.getElementById("summary"), `Brazil, round ${turno}`, summarize(nat), data.cand,
    "Circle area is votes cast, including blank and null.");
  stateTable(document.getElementById("table"), data, turno);
  legend(r);
}

function tip(e, n) {
  showTip(e, n.name, [
    { value: fmt(n.s.total), label: "votes cast" },
    ...rowsFor(n.s, data.cand).filter(c => c.pct >= 0.01).slice(0, 3).map(c => ({
      color: candColor(c.numero), value: pct(c.pct), label: `${c.cand.short} · ${fmt(c.votos)}` })),
  ]);
}

function legend(r) {
  gLegend.html("").attr("transform", `translate(${W - 120}, ${H - 20})`);
  [5e6, 20e6].forEach((v, i) => {
    const rr = r(v);
    if (!(rr > 0)) return;
    gLegend.append("circle").attr("cy", -rr).attr("r", rr).attr("fill", "none").attr("stroke", css("--ink-3"));
    gLegend.append("text").attr("x", 0).attr("y", -2 * rr - 4).attr("text-anchor", "middle")
      .attr("font-size", 11).text(`${v / 1e6}M votes`);
  });
}

onSchemeChange(render);
render();
