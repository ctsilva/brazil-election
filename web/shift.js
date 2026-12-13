import { load, header, summarize, marginColor, css, fmt, showTip, hideTip, onSchemeChange } from "./common.js";

const data = await load();
const F = data.cand.get(22).short, L = data.cand.get(13).short;
header("shift.html", "Round 1 to round 2",
  `How the margin between ${L} and ${F} changed. Blue moved towards ${F}, red towards ${L}.`);
if (!data.res.turnos.includes(2)) {
  d3.select("main").html("<p>Round 2 results are not in the data yet.</p>");
  throw new Error("no round 2");
}
const W = 700, H = 700, CAP = 0.15;   // full color at a 15 point swing
const svg = d3.select("#map").attr("viewBox", `0 0 ${W} ${H}`);
const path = d3.geoPath(d3.geoMercator().fitExtent([[10, 10], [W - 10, H - 10]], data.states));

let level = new URLSearchParams(location.search).get("level") === "muni" ? "muni" : "state";
const seg = d3.select("#filters").append("div").attr("class", "seg").attr("role", "group").attr("aria-label", "Level");
const LEVELS = [["state", "States"], ["muni", "Municipalities"]];
seg.selectAll("button").data(LEVELS).join("button").attr("type", "button").text(d => d[1])
  .on("click", (_, d) => { level = d[0]; syncSeg(); render(); });
const syncSeg = () => seg.selectAll("button").attr("aria-pressed", d => String(d[0] === level));
syncSeg();

const gRegions = svg.append("g");
const gLines = svg.append("path").attr("class", "state-lines");
const gOverseas = svg.append("g").attr("transform", `translate(70, ${H - 80})`);

// Margin is (Flávio - Lula) / valid votes, as everywhere else; shift = round 2 - round 1.
function shiftOf(t) {
  if (!t?.[1] || !t?.[2]) return null;
  const a = summarize(t[1]).margin, b = summarize(t[2]).margin;
  return { r1: a, r2: b, shift: b - a };
}
const trendOf = f => level === "state" ? data.res.state[f.properties.id] : data.res.muni[f.properties.cd_ibge]?.t;
const nameOf = f => level === "state" ? f.properties.name : `${f.properties.name} · ${f.properties.uf}`;
const signed = x => (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(1);
const leadText = m => Math.abs(m) < 0.0005 ? "tie" : `${m > 0 ? F : L} +${(Math.abs(m) * 100).toFixed(1)}`;
const towards = s => Math.abs(s) < 0.0005 ? "no change" : `${signed(s)} points, towards ${s > 0 ? F : L}`;

function render() {
  const feats = level === "state" ? data.states.features : data.munis.features;
  gRegions.selectAll("path").data(feats, f => f.properties.cd_ibge ?? f.properties.id)
    .join("path")
    .attr("class", `region ${level}`).attr("d", path).attr("tabindex", level === "state" ? 0 : null)
    .attr("aria-label", nameOf)
    .attr("fill", f => { const s = shiftOf(trendOf(f)); return s ? marginColor(s.shift, CAP) : css("--hairline"); })
    .on("pointermove", hover)
    .on("focus", e => { const r = e.target.getBoundingClientRect(); hover({ clientX: r.x, clientY: r.y }, d3.select(e.target).datum()); })
    .on("pointerleave blur", hideTip);
  gLines.attr("d", level === "muni" ? path({ type: "GeometryCollection", geometries: data.states.features.map(f => f.geometry) }) : null);
  overseas();
  summary();
  table();
  legend();
}

function tipFor(e, title, s) {
  if (!s) return showTip(e, title, [{ label: "no results", value: "—" }]);
  showTip(e, title, [
    { value: leadText(s.r1), label: "round 1" },
    { value: leadText(s.r2), label: "round 2" },
    { value: signed(s.shift), label: `points, ${s.shift >= 0 ? "towards " + F : "towards " + L}` },
  ]);
}
function hover(e, f) { tipFor(e, nameOf(f), shiftOf(trendOf(f))); }

function overseas() {
  const s = shiftOf(data.res.state.ZZ);
  gOverseas.html("");
  if (!s) return;
  gOverseas.append("circle").attr("r", 12).attr("fill", marginColor(s.shift, CAP))
    .attr("class", "region").attr("tabindex", 0).attr("aria-label", "Overseas")
    .on("pointermove", e => tipFor(e, "Overseas", s)).on("pointerleave", hideTip);
  gOverseas.append("text").attr("x", 18).attr("y", 4).attr("font-size", 12).text("Overseas");
}

// Side panel: national swing and how many places moved each way.
function summary() {
  const nat = r => Object.values(data.res.state).reduce((o, v) => {
    for (const [n, c] of Object.entries(v[r] ?? {})) o[n] = (o[n] ?? 0) + c; return o; }, {});
  const s = shiftOf({ 1: nat(1), 2: nat(2) });
  const feats = (level === "state" ? data.states.features : data.munis.features)
    .map(f => shiftOf(trendOf(f))).filter(Boolean);
  const toL = feats.filter(x => x.shift < 0).length, toF = feats.filter(x => x.shift > 0).length;
  const flips = feats.filter(x => x.r1 * x.r2 < 0).length;
  const el = d3.select("#summary").html("");
  el.append("h2").text("Brazil");
  const rows = el.append("div").attr("class", "rows");
  for (const [label, val] of [
    ["Round 1", leadText(s.r1)], ["Round 2", leadText(s.r2)], ["National swing", towards(s.shift)],
    [`${level === "state" ? "States" : "Municipalities"} towards ${L}`, fmt(toL)],
    [`${level === "state" ? "States" : "Municipalities"} towards ${F}`, fmt(toF)],
    ["Changed winner", fmt(flips)]]) {
    const row = rows.append("div").attr("class", "row").style("grid-template-columns", "1fr auto");
    row.append("span").text(label);
    row.append("span").attr("class", "pct").text(val);
  }
  el.append("p").attr("class", "note")
    .text("Margins are shares of nominal votes (blank and null excluded). Overseas votes are included in the national figures.");
}

function table() {
  const t = d3.select("#table").html("");
  t.append("thead").append("tr").selectAll("th")
    .data(["State", "Round 1", "Round 2", "Shift (points)"]).join("th").text(d => d);
  const body = t.append("tbody");
  for (const uf of Object.keys(data.res.state).sort()) {
    const s = shiftOf(data.res.state[uf]);
    if (!s) continue;
    const tr = body.append("tr");
    tr.append("td").text(uf);
    tr.append("td").text(leadText(s.r1));
    tr.append("td").text(leadText(s.r2));
    tr.append("td").text(`${signed(s.shift)} (${s.shift >= 0 ? F : L})`);
  }
}

function legend() {
  const el = d3.select("#legend").html("");
  el.append("span").text(`Towards ${L}`);
  const bar = el.append("span").style("display", "inline-flex").style("gap", "2px");
  d3.range(-1, 1.001, 0.25).forEach(s => bar.append("span").style("width", "22px").style("height", "10px")
    .style("background", marginColor(s * CAP, CAP)).style("display", "inline-block"));
  el.append("span").text(`Towards ${F}`);
  el.append("span").style("margin-left", "8px").text(`Full color is a swing of ${CAP * 100} points or more.`);
}

onSchemeChange(render);
render();
