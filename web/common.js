// Shared helpers for the three maps. Plain ES module, d3 comes from the page.
export const NAV = [
  ["winner.html", "Winner"], ["lead.html", "Size of lead"], ["cartogram.html", "Cartogram"],
  ["shift.html", "Shift"], ["turnout.html", "Turnout"], ["results.html", "Results"],
];
const SPECIAL = { 95: "Blank", 96: "Null" };
const MAIN = [22, 13];   // the two candidates the diverging scale compares

export async function load() {
  const [res, states, munis] = await Promise.all([
    d3.json("data/results.json"), d3.json("data/states.geojson"), d3.json("data/municipalities.geojson"),
  ]);
  const cand = new Map(res.candidates.map(c => [c.numero, {
    ...c, short: titleCase(c.name), label: `${titleCase(c.name)} (${c.party})`,
  }]));
  return { res, states, munis, cand };
}

export function titleCase(s) {
  return s.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
          .replace(/\b(Da|De|Do|Dos|Das)\b/g, m => m.toLowerCase());
}

// votes: {numero: votos}. Returns valid-vote shares for candidates plus blank/null.
export function summarize(votes) {
  const rows = Object.entries(votes).map(([n, v]) => [+n, v]);
  const cands = rows.filter(([n]) => !SPECIAL[n]).sort((a, b) => b[1] - a[1]);
  const valid = d3.sum(cands, d => d[1]);
  const blank = votes[95] ?? 0, nul = votes[96] ?? 0;
  const v22 = votes[22] ?? 0, v13 = votes[13] ?? 0;
  const winner = cands[0]?.[0];
  return {
    cands: cands.map(([n, v]) => ({ numero: n, votos: v, pct: valid ? v / valid : 0 })),
    valid, blank, null: nul, total: valid + blank + nul, winner,
    // margin > 0 favours MAIN[0] (blue pole), < 0 favours MAIN[1] (red pole)
    margin: valid ? (v22 - v13) / valid : 0,
    lead: Math.abs(v22 - v13), leader: v22 === v13 ? null : (v22 > v13 ? 22 : 13),
  };
}

export const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const candColor = n => n === 22 ? css("--c22") : n === 13 ? css("--c13") : css("--other");

// Diverging: gray midpoint -> pole color. |margin| of 0.5 or more is full strength.
export function marginColor(m, cap = 0.5) {
  const t = Math.min(1, Math.abs(m) / cap);
  return d3.interpolateRgb(css("--mid"), m >= 0 ? css("--c22") : css("--c13"))(0.12 + 0.88 * t);
}

export const fmt = d3.format(",");
export const pct = (x, d = 1) => (x * 100).toFixed(d) + "%";
export const rowsFor = (s, cand) => s.cands.map(c => ({ ...c, cand: cand.get(c.numero) }));

export function header(current, title, sub) {
  document.title = `${title} · Brazil 2026`;
  document.querySelector("header").innerHTML = `
    <h1>${title}</h1><p class="sub">${sub}</p>
    <nav>${NAV.map(([h, t]) => `<a href="${h}"${h === current ? ' aria-current="page"' : ""}>${t}</a>`).join("")}</nav>`;
}

// One tooltip element, content built with textContent (labels are data).
const tip = d3.select("body").append("div").attr("class", "tooltip").attr("role", "status");
export function showTip(event, title, lines) {
  tip.selectAll("*").remove();
  tip.append("b").text(title);
  for (const l of lines) {
    const row = tip.append("div").attr("class", "line");
    if (l.color) row.append("i").style("background", l.color);
    row.append("span").attr("class", "val").text(l.value);
    row.append("span").text(l.label);
  }
  const { innerWidth: w, innerHeight: h } = window;
  const x = Math.min(event.clientX + 14, w - 250), y = Math.min(event.clientY + 14, h - 140);
  tip.style("left", x + "px").style("top", y + "px").style("opacity", 1);
}
export const hideTip = () => tip.style("opacity", 0);

// Round selector: with a single round it is shown but disabled.
export function roundControl(turnos, onChange) {
  const sel = d3.select(".filters").append("label").text("Round ")
    .append("select").attr("aria-label", "Round").property("disabled", turnos.length < 2);
  sel.selectAll("option").data(turnos).join("option").attr("value", d => d).text(d => `Round ${d}`);
  sel.property("value", turnos.at(-1));
  sel.on("change", () => onChange(+sel.property("value")));
  return () => +sel.property("value");
}

export function onSchemeChange(fn) {
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", fn);
}

// Side panel: bar + list for a set of votes.
export function renderSummary(el, title, s, cand, note = "") {
  el.innerHTML = "";
  const root = d3.select(el);
  root.append("h2").text(title);
  const all = rowsFor(s, cand);
  const big = all.filter(r => r.pct >= 0.01), small = all.filter(r => r.pct < 0.01);
  const items = small.length ? [...big, { numero: 0, votos: d3.sum(small, r => r.votos),
    pct: d3.sum(small, r => r.pct), cand: { short: `Others (${small.length})` } }] : big;
  const bar = root.append("div").attr("class", "bar");
  items.forEach(r => bar.append("span").style("flex", r.votos).style("background", candColor(r.numero)));
  const list = root.append("div").attr("class", "rows");
  for (const r of items) {
    const row = list.append("div").attr("class", "row");
    row.append("span").attr("class", "key").style("background", candColor(r.numero));
    row.append("span").text(r.cand.short);
    const right = row.append("span");
    right.append("span").attr("class", "pct").text(pct(r.pct));
    right.append("div").attr("class", "n").text(fmt(r.votos));
  }
  root.append("p").attr("class", "note")
    .text(`${fmt(s.blank)} blank and ${fmt(s.null)} null votes are not in the percentages. ${note}`);
}

// Table view for every mark on the map (a tooltip is never the only way in).
export function stateTable(el, data, turno) {
  const t = d3.select(el).html("");
  const top = data.res.candidates.filter(c => ![95, 96].includes(c.numero))
    .map(c => c.numero).filter(n => n === 22 || n === 13);
  const head = ["State", ...top.map(n => data.cand.get(n).short), "Winner margin"];
  t.append("thead").append("tr").selectAll("th").data(head).join("th").text(d => d);
  const rows = Object.entries(data.res.state).filter(([, v]) => v[turno]).map(([uf, v]) => ({ uf, s: summarize(v[turno]) }))
    .sort((a, b) => d3.ascending(a.uf, b.uf));
  const body = t.append("tbody");
  for (const r of rows) {
    const tr = body.append("tr");
    tr.append("td").text(r.uf);
    top.forEach(n => tr.append("td").text(pct(r.s.cands.find(c => c.numero === n)?.pct ?? 0)));
    tr.append("td").text(r.s.leader ? `${data.cand.get(r.s.leader).short} +${fmt(r.s.lead)}` : "tie");
  }
}
