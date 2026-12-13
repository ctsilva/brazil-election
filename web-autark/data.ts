/**
 * Data loading and derived metrics for the election example.
 *
 * Reads the files produced by the D3 project (web/data, symlinked at /data) and turns each
 * geography (municipalities, states) into one GeoJSON collection whose feature properties are
 * the numbers we visualize. autk-map and autk-plot both read plain feature properties, so this
 * is the only place that knows the shape of results.json.
 */
import type { Feature, FeatureCollection, Geometry } from 'geojson';

export type Round = '1' | '2';
export type Level = 'municipality' | 'state';

// Candidate numbers as keys in results.json, and the special non-candidate entries.
const LULA = '13';
const FLAVIO = '22';
const BLANK = '95';
const NULL_VOTE = '96';

/** Votes per candidate number (as a string key), including blank/null. */
type Votes = Record<string, number>;
type Turnout = [registered: number, voted: number];

export interface Results {
  /** Municipal votes by IBGE code: `t[round][candidate]`. */
  muni: Record<string, { t: Record<string, Votes> }>;
  /** State votes by UF: `[round][candidate]`. */
  state: Record<string, Record<string, Votes>>;
  turnout: {
    muni: Record<string, Record<string, Turnout>>;
    state: Record<string, Record<string, Turnout>>;
  };
}

/** Properties of one place (a municipality or a state). Shares and margins are fractions (0..1). */
export interface PlaceProps {
  /** IBGE code for municipalities, UF letters for states. Key into results.json. */
  code: string;
  name: string;
  /** Municipality: its state (UF). State: its region. */
  subtitle: string;

  // --- for the round currently selected (see applyRound) ---
  /** (Flávio - Lula) / valid votes. Negative favors Lula (red), positive Flávio (blue). */
  margin: number;
  /** The margin in percentage points (-100..100), for plots whose axis labels can't format fractions. */
  marginPoints: number;
  lulaShare: number;
  flavioShare: number;
  /** Share of registered voters who voted. */
  turnout: number;
  /** Valid votes cast (candidates only, no blank or null). */
  validVotes: number;

  // --- independent of the selected round ---
  margin1: number;
  margin2: number;
  /** margin2 - margin1. Negative: moved toward Lula (red). Positive: toward Flávio (blue). */
  shift: number;
  shiftPoints: number;

  // --- rounded for display in the table (autk-plot prints numbers as they are) ---
  marginPts: number;
  turnoutPct: number;
  margin1Pts: number;
  margin2Pts: number;
  shiftPts: number;
}

/** Percentage points (or percent) from a fraction, rounded to one decimal. */
const pts = (fraction: number) => Math.round(fraction * 1000) / 10;

export type Places = FeatureCollection<Geometry, PlaceProps>;
export type Place = Feature<Geometry, PlaceProps>;

export interface ElectionData {
  places: Record<Level, Places>;
  /** Rounds present in the data, e.g. ['1', '2']. */
  rounds: Round[];
}

export const getJson = <T>(url: string): Promise<T> => fetch(url).then(r => r.json());

let results: Results;

/** Loads all files, normalizes the properties of both geographies, and fills in `round`. */
export async function loadElectionData(round: Round): Promise<ElectionData> {
  const [munis, states, res] = await Promise.all([
    getJson<FeatureCollection<Geometry, Record<string, string>>>('/data/municipalities.geojson'),
    getJson<FeatureCollection<Geometry, Record<string, string>>>('/data/states.geojson'),
    getJson<Results>('/data/results.json'),
  ]);
  results = res;

  const places: Record<Level, Places> = {
    municipality: normalize(munis, p => ({ code: p.cd_ibge, subtitle: p.uf })),
    state: normalize(states, p => ({ code: p.id, subtitle: p.region })),
  };

  // Rounds that exist for at least one municipality.
  const present = new Set<string>();
  for (const m of Object.values(res.muni)) Object.keys(m.t).forEach(r => present.add(r));
  const rounds = (['1', '2'] as Round[]).filter(r => present.has(r));

  for (const level of Object.keys(places) as Level[]) {
    computeShift(places[level], level);
    applyRound(places[level], level, round);
  }
  return { places, rounds };
}

/** Copies a raw GeoJSON collection into the `Places` shape (metrics start at zero). */
export function normalize(
  geo: FeatureCollection<Geometry, Record<string, string>>,
  pick: (p: Record<string, string>) => { code: string; subtitle: string },
): Places {
  return {
    ...geo,
    features: geo.features.map(f => ({
      ...f,
      properties: {
        name: f.properties.name, ...pick(f.properties),
        margin: 0, marginPoints: 0, lulaShare: 0, flavioShare: 0, turnout: 0, validVotes: 0,
        margin1: 0, margin2: 0, shift: 0, shiftPoints: 0,
        marginPts: 0, turnoutPct: 0, margin1Pts: 0, margin2Pts: 0, shiftPts: 0,
      },
    })),
  };
}

/** Votes and turnout of one place in one round (empty if the place has no data). */
function lookup(level: Level, code: string, round: Round): { votes: Votes; turnout: Turnout } {
  return level === 'municipality'
    ? { votes: results.muni[code]?.t[round] ?? {}, turnout: results.turnout.muni[code]?.[round] ?? [0, 0] }
    : { votes: results.state[code]?.[round] ?? {}, turnout: results.turnout.state[code]?.[round] ?? [0, 0] };
}

/** Valid votes, both candidates' votes, and the (Flávio - Lula) margin. */
function summarize(votes: Votes) {
  const valid = Object.entries(votes)
    .filter(([n]) => n !== BLANK && n !== NULL_VOTE)
    .reduce((sum, [, v]) => sum + v, 0);
  const lula = votes[LULA] ?? 0;
  const flavio = votes[FLAVIO] ?? 0;
  return { valid, lula, flavio, margin: valid ? (flavio - lula) / valid : 0 };
}

/** Fills the round-independent properties: the margin in each round and the change between them. */
function computeShift(places: Places, level: Level): void {
  for (const f of places.features) {
    const margin1 = summarize(lookup(level, f.properties.code, '1').votes).margin;
    const margin2 = summarize(lookup(level, f.properties.code, '2').votes).margin;
    Object.assign(f.properties, {
      margin1, margin2, shift: margin2 - margin1, shiftPoints: (margin2 - margin1) * 100,
      margin1Pts: pts(margin1), margin2Pts: pts(margin2), shiftPts: pts(margin2 - margin1),
    });
  }
}

/**
 * Overwrites the properties tied to one round, in place.
 * Places without data get zeros so every feature stays plottable.
 */
export function applyRound(places: Places, level: Level, round: Round): void {
  for (const f of places.features) {
    const { votes, turnout: [registered, voted] } = lookup(level, f.properties.code, round);
    const { valid, lula, flavio, margin } = summarize(votes);
    Object.assign(f.properties, {
      margin,
      marginPoints: margin * 100,
      lulaShare: valid ? lula / valid : 0,
      flavioShare: valid ? flavio / valid : 0,
      turnout: registered ? voted / registered : 0,
      validVotes: valid,
      marginPts: pts(margin),
      turnoutPct: registered ? pts(voted / registered) : 0,
    });
  }
}
