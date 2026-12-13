import { load, header, summarize, fmt, pct, candColor } from "./common.js";

const data = await load();
header("results.html", "National results", "Votes by candidate and round, as shares of valid votes, with turnout and spoiled ballots.");
const T = data.res.turnout;
const turnos = data.res.turnos;

// Add up the state tallies (overseas is the ZZ entry, so it is included).
const nat = t => Object.values(data.res.state).reduce((o, v) => {
  for (const [n, c] of Object.entries(v[t] ?? {})) o[n] = (o[n] ?? 0) + c; return o; }, {});
const S = Object.fromEntries(turnos.map(t => [t, summarize(nat(t))]));

const cell = (tr, text) => tr.append("td").text(text);
const rounds = turnos.flatMap(t => [`Round ${t} votes`, `Round ${t} %`]);

// Candidates, ordered by their votes in the last round, then the first.
const numeros = [...new Set(turnos.flatMap(t => S[t].cands.map(c => c.numero)))];
const votes = (n, t) => S[t].cands.find(c => c.numero === n);
numeros.sort((a, b) => d3.descending(votes(a, turnos.at(-1))?.votos ?? 0, votes(b, turnos.at(-1))?.votos ?? 0)
  || d3.descending(votes(a, turnos[0])?.votos ?? 0, votes(b, turnos[0])?.votos ?? 0));

const tc = d3.select("#cands").html("");
tc.append("thead").append("tr").selectAll("th").data(["Candidate", ...rounds]).join("th").text(d => d);
const body = tc.append("tbody");
for (const n of numeros) {
  const c = data.cand.get(n), tr = body.append("tr");
  const first = tr.append("td");
  first.append("span").style("display", "inline-block").style("width", "10px").style("height", "10px")
    .style("border-radius", "2px").style("margin-right", "8px").style("background", candColor(n));
  first.append("span").text(`${c.short} (${c.party})`);
  for (const t of turnos) {
    const v = votes(n, t);
    cell(tr, v ? fmt(v.votos) : "—"); cell(tr, v ? pct(v.pct, 2) : "—");
  }
}
const foot = tc.append("tfoot").append("tr");
foot.append("td").text("Valid votes");
for (const t of turnos) { cell(foot, fmt(S[t].valid)); cell(foot, "100%"); }

// Turnout block.
const tot = t => ({ aptos: d3.sum(Object.values(T.state), v => v[t]?.[0] ?? 0), comp: d3.sum(Object.values(T.state), v => v[t]?.[1] ?? 0) });
const rows = [
  ["Registered voters", t => fmt(tot(t).aptos)],
  ["Turnout", t => `${fmt(tot(t).comp)} (${pct(tot(t).comp / tot(t).aptos, 2)})`],
  ["Abstention", t => `${fmt(tot(t).aptos - tot(t).comp)} (${pct(1 - tot(t).comp / tot(t).aptos, 2)})`],
  ["Blank votes", t => `${fmt(S[t].blank)} (${pct(S[t].blank / tot(t).comp, 2)})`],
  ["Null votes", t => `${fmt(S[t].null)} (${pct(S[t].null / tot(t).comp, 2)})`],
];
const tt = d3.select("#totals").html("");
tt.append("thead").append("tr").selectAll("th").data(["", ...turnos.map(t => `Round ${t}`)]).join("th").text(d => d);
const tb = tt.append("tbody");
for (const [label, f] of rows) {
  const tr = tb.append("tr"); tr.append("td").text(label);
  for (const t of turnos) cell(tr, f(t));
}
d3.select("#note").text("Percentages of candidates are shares of valid votes. Blank and null shares, and turnout, are shares of votes cast and registered voters. Overseas voters are included.");
