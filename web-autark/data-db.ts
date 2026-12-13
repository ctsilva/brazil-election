/**
 * Same job as data.ts, but the numbers are computed by autk-db (DuckDB in the browser) with SQL
 * instead of JavaScript loops. The exports match data.ts, so main.ts can use either.
 *
 *   results.json --flatten--> `votes` and `turnout` tables --SQL--> `metrics` table
 *   --rows--> feature properties (merged by place code)
 *
 * The geometry is still fetched directly: exporting 5,570 polygons back out of the database
 * (`getLayer`) would only slow the start-up, and no spatial query needs them.
 */
import { AutkDb } from '@urban-toolkit/autk-db';
import type { FeatureCollection, Geometry } from 'geojson';
import { getJson, normalize, type ElectionData, type Level, type Places, type Results, type Round } from './data';

export type { ElectionData, Level, Place, PlaceProps, Places, Round } from './data';

/**
 * Every metric the page uses, per place and round. Margins are (Flávio - Lula) / valid votes;
 * the shift is round 2 minus round 1. `*Points` and `*Pts` are the same numbers in percentage
 * points (the latter rounded, for the table). The aliases are quoted to keep their camelCase.
 */
const METRICS_SQL = `
  WITH v AS (
    SELECT level, code, rnd,
           CAST(SUM(votes) FILTER (WHERE cand NOT IN ('95', '96')) AS DOUBLE) AS valid,
           CAST(SUM(votes) FILTER (WHERE cand = '13') AS DOUBLE) AS lula,
           CAST(SUM(votes) FILTER (WHERE cand = '22') AS DOUBLE) AS flavio
    FROM votes
    GROUP BY level, code, rnd
  ),
  m AS (
    SELECT v.level, v.code, v.rnd, v.valid AS "validVotes",
           COALESCE(lula / NULLIF(valid, 0), 0) AS "lulaShare",
           COALESCE(flavio / NULLIF(valid, 0), 0) AS "flavioShare",
           COALESCE((flavio - lula) / NULLIF(valid, 0), 0) AS margin,
           COALESCE(CAST(t.voted AS DOUBLE) / NULLIF(t.registered, 0), 0) AS turnout
    FROM v LEFT JOIN turnout t ON t.level = v.level AND t.code = v.code AND t.rnd = v.rnd
  ),
  s AS (
    SELECT *,
           COALESCE(MAX(margin) FILTER (WHERE rnd = '1') OVER (PARTITION BY level, code), 0) AS margin1,
           COALESCE(MAX(margin) FILTER (WHERE rnd = '2') OVER (PARTITION BY level, code), 0) AS margin2
    FROM m
  )
  SELECT level, code, rnd, "validVotes", "lulaShare", "flavioShare", margin, turnout, margin1, margin2,
         margin2 - margin1 AS shift,
         margin * 100 AS "marginPoints",
         (margin2 - margin1) * 100 AS "shiftPoints",
         ROUND(margin * 100, 1) AS "marginPts",
         ROUND(turnout * 100, 1) AS "turnoutPct",
         ROUND(margin1 * 100, 1) AS "margin1Pts",
         ROUND(margin2 * 100, 1) AS "margin2Pts",
         ROUND((margin2 - margin1) * 100, 1) AS "shiftPts"
  FROM s`;

type MetricsRow = Record<string, number | string> & { level: Level; code: string; rnd: Round };

/** metrics[level][code][round]: the SQL result, indexed for the merge below. */
let metrics: Record<Level, Map<string, MetricsRow>>;
const key = (code: string, round: Round) => `${code}|${round}`;

/** Loads the geometry and the results, runs the SQL, and fills in `round`. */
export async function loadElectionData(round: Round): Promise<ElectionData> {
  const [munis, states, results] = await Promise.all([
    getJson<FeatureCollection<Geometry, Record<string, string>>>('/data/municipalities.geojson'),
    getJson<FeatureCollection<Geometry, Record<string, string>>>('/data/states.geojson'),
    getJson<Results>('/data/results.json'),
  ]);

  const places: Record<Level, Places> = {
    municipality: normalize(munis, p => ({ code: p.cd_ibge, subtitle: p.uf })),
    state: normalize(states, p => ({ code: p.id, subtitle: p.region })),
  };

  const rows = await computeMetrics(results);
  metrics = { municipality: new Map(), state: new Map() };
  for (const row of rows) metrics[row.level].set(key(row.code, row.rnd), row);

  const rounds = (['1', '2'] as Round[]).filter(r => rows.some(row => row.rnd === r));
  for (const level of Object.keys(places) as Level[]) applyRound(places[level], level, round);
  return { places, rounds };
}

/** Overwrites the properties tied to one round, in place. Places without a row keep zeros. */
export function applyRound(places: Places, level: Level, round: Round): void {
  for (const f of places.features) {
    const row = metrics[level].get(key(f.properties.code, round));
    if (!row) continue;
    const { level: _level, code: _code, rnd: _rnd, ...values } = row;
    Object.assign(f.properties, values);
  }
}

/** Loads the results into DuckDB as two flat tables and runs METRICS_SQL over them. */
async function computeMetrics(results: Results): Promise<MetricsRow[]> {
  const votes: Record<string, string | number>[] = [];
  const turnout: Record<string, string | number>[] = [];

  const add = (level: Level, code: string, rnd: string, candidates: Record<string, number> | undefined) => {
    for (const [cand, n] of Object.entries(candidates ?? {})) votes.push({ level, code, rnd, cand, votes: n });
  };
  for (const [code, m] of Object.entries(results.muni)) for (const rnd in m.t) add('municipality', code, rnd, m.t[rnd]);
  for (const [code, byRound] of Object.entries(results.state)) for (const rnd in byRound) add('state', code, rnd, byRound[rnd]);

  for (const level of ['municipality', 'state'] as Level[]) {
    const source = level === 'municipality' ? results.turnout.muni : results.turnout.state;
    for (const [code, byRound] of Object.entries(source)) {
      for (const [rnd, [registered, voted]] of Object.entries(byRound)) turnout.push({ level, code, rnd, registered, voted });
    }
  }

  const db = new AutkDb();
  await db.init();
  await db.loadJson({ outputTableName: 'votes', jsonObject: votes });
  await db.loadJson({ outputTableName: 'turnout', jsonObject: turnout });
  return await db.rawQuery<MetricsRow[]>({ query: METRICS_SQL, output: { type: 'RETURN_OBJECT' } }) as MetricsRow[];
}
