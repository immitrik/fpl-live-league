// The tables of the former Google Sheet, computed as the Python script did: official FPL points and
// multipliers (no provisional bonus or projected auto-subs). Pure: no DOM, no network.
import { netTransfers } from './scoring.js';

const POS = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };
const TOP_PLAYERS = { GK: 5, DEF: 6, MID: 8, FWD: 6 };

const desc = (key) => (a, b) => b[key] - a[key];
const byName = (a, b) => String(a.name).localeCompare(String(b.name));
const sum = (list, key) => list.reduce((s, x) => s + x[key], 0);

function groupBy(list, keyFn) {
  const groups = new Map();
  for (const item of list) {
    const key = keyFn(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.values()];
}

export function buildSheet({ bootstrap, ctx, standings, picks, transfers, gw }) {
  const elements = new Map(bootstrap.elements.map((e) => [e.id, e]));
  const player = (id) => {
    const e = elements.get(id) || {};
    return {
      id,
      name: [e.first_name, e.second_name].filter(Boolean).join(' ') || e.web_name || `#${id}`,
      type: e.element_type,
      pos: POS[e.element_type] || '',
      club: e.team,
      team: ctx.teams.get(e.team)?.short ?? '',
      cost: e.now_cost || 0,
      points: ctx.liveById.get(id)?.basePoints ?? 0,
    };
  };

  const squads = [];
  const bench = [];
  const chips = [];
  const teamValue = [];
  const made = [];
  const impact = [];
  const detail = [];

  for (const s of [...standings].sort((a, b) => a.entry - b.entry)) {
    const data = picks.get(s.entry);
    if (!data) continue;
    const owner = s.player_name;
    const history = data.entry_history || {};
    const cost = history.event_transfers_cost || 0;

    const rows = data.picks
      .map((p) => {
        const info = player(p.element);
        return {
          ...info,
          owner,
          status: p.position >= 12 ? 'SUB' : p.is_captain ? 'Cap' : p.is_vice_captain ? 'Vice Cap' : '',
          position: p.position,
          tablePoints: info.points * p.multiplier,
        };
      })
      .sort((a, b) => a.type - b.type || a.position - b.position);
    squads.push({ owner, entryName: s.entry_name, rows, total: sum(rows, 'tablePoints') });

    bench.push({ points: history.points_on_bench ?? 0, name: owner });
    if (data.active_chip) chips.push({ chip: data.active_chip, owner });
    teamValue.push({
      owner,
      entryName: s.entry_name,
      value: history.value,
      bank: history.bank,
      transfers: history.event_transfers || 0,
      cost,
    });

    const list = (transfers.get(s.entry) || []).filter((t) => t.event === gw);
    if (!list.length) continue;
    const pair = (elementIn, elementOut) => {
      const a = player(elementIn);
      const b = player(elementOut);
      return { owner, nameIn: a.name, pointsIn: a.points, nameOut: b.name, pointsOut: b.points, net: a.points - b.points };
    };
    const raw = [...list].sort((a, b) => player(a.element_out).type - player(b.element_out).type);
    made.push(...raw.map((t) => ({ ...pair(t.element_in, t.element_out), event: t.event })));
    const net = sum(list.map((t) => pair(t.element_in, t.element_out)), 'net');
    impact.push({ owner, entryName: s.entry_name, net, cost, finalNet: net - cost });
    detail.push(...netTransfers(list).map((c) => pair(c.elementIn, c.elementOut)));
  }

  const all = squads.flatMap((s) => s.rows);

  const frequency = groupBy(all, (p) => p.id)
    .map((g) => ({ ...g[0], owners: g.length }))
    .sort((a, b) => b.owners - a.owners || byName(a, b));
  const playerStats = Object.fromEntries(Object.values(POS).map((pos) => [pos, frequency.filter((p) => p.pos === pos)]));

  const captains = groupBy(all.filter((p) => p.status === 'Cap'), (p) => p.id)
    .map((g) => ({ name: g[0].name, owners: g.length }))
    .sort((a, b) => b.owners - a.owners || byName(a, b));

  // A player appears twice if managers got different points from him (captaincy, bench).
  const topPlayers = Object.entries(TOP_PLAYERS).flatMap(([pos, take]) =>
    groupBy(all.filter((p) => p.pos === pos), (p) => `${p.id}:${p.tablePoints}`)
      .map((g) => g[0])
      .sort((a, b) => b.tablePoints - a.tablePoints || byName(a, b))
      .slice(0, take),
  );

  const teamStats = groupBy(all, (p) => p.team)
    .map((g) => ({ team: g[0].team, owners: g.length }))
    .sort((a, b) => b.owners - a.owners || a.team.localeCompare(b.team));

  const gwStandings = squads
    .map((s) => ({ owner: s.owner, tablePoints: s.total }))
    .sort(desc('tablePoints'))
    .map((r, i) => ({ rank: i + 1, ...r }));

  const starters = all.filter((p) => p.status !== 'SUB');
  const differentials = groupBy(starters, (p) => p.id)
    .map((g) => ({ ...g[0], owners: g.length }))
    .filter((p) => p.owners <= 2 && p.points > 6)
    .sort((a, b) => b.points - a.points || byName(a, b));

  const captained = new Set(all.filter((p) => p.status === 'Cap').map((p) => p.id));

  return {
    squads,
    gwStandings,
    average: gwStandings.length ? sum(gwStandings, 'tablePoints') / gwStandings.length : 0,
    transfers: made,
    teamValue,
    impact,
    detail,
    differentials,
    playerStats,
    captains,
    topPlayers,
    teamStats,
    bench: bench.sort(desc('points')),
    chips,
    bestTeam: bestGwTeam(groupBy(starters, (p) => p.id).map((g) => ({ ...g[0], canCaptain: captained.has(g[0].id) }))),
  };
}

// ---------------------------------------------------------------- league GW best team

const BUDGET = 1000; // tenths of a million
const MAX_PER_CLUB = 3;
const LIMITS = { 1: [1, 1], 2: [3, 5], 3: [2, 5], 4: [1, 3] };
const SIZE = BUDGET + 1;

const emptyRow = () => new Float64Array(SIZE).fill(-Infinity);

/** value[c][k][b]: best points from exactly k players costing <= b, with (c=1) or without the captain. */
function positionTable(items, maxK) {
  const value = [0, 1].map(() => Array.from({ length: maxK + 1 }, emptyRow));
  value[0][0].fill(0);
  const taken = items.map(() => new Uint8Array(2 * (maxK + 1) * SIZE)); // 1 = picked, 2 = picked as captain
  items.forEach((item, i) => {
    for (let k = maxK; k >= 1; k--) {
      for (let b = BUDGET; b >= item.cost; b--) {
        const rest = b - item.cost;
        for (const c of [1, 0]) {
          let best = value[c][k][b];
          let how = 0;
          const plain = value[c][k - 1][rest] + item.points;
          if (plain > best) [best, how] = [plain, 1];
          if (c === 1 && item.canCaptain) {
            const asCaptain = value[0][k - 1][rest] + item.points * 2;
            if (asCaptain > best) [best, how] = [asCaptain, 2];
          }
          if (how) {
            value[c][k][b] = best;
            taken[i][(c * (maxK + 1) + k) * SIZE + b] = how;
          }
        }
      }
    }
  });
  const pick = (k, b, c) => {
    const picked = [];
    for (let i = items.length - 1; i >= 0 && k > 0; i--) {
      const how = taken[i][(c * (maxK + 1) + k) * SIZE + b];
      if (!how) continue;
      picked.push({ ...items[i], isCaptain: how === 2 });
      if (how === 2) c = 0;
      b -= items[i].cost;
      k--;
    }
    return picked;
  };
  return { value, pick };
}

/** Best XI ignoring the club limit. */
function solve(pool) {
  const tables = {};
  for (const type of [1, 2, 3, 4]) tables[type] = positionTable(pool.filter((p) => p.type === type), LIMITS[type][1]);

  // Join two position groups over the shared budget, remembering how the budget was split.
  const join = (left, type, k) => {
    const value = [emptyRow(), emptyRow()];
    const from = [new Int32Array(SIZE), new Int32Array(SIZE)];
    const right = tables[type].value;
    for (const [a, c] of [[0, 0], [1, 0], [0, 1]]) {
      const out = a + c;
      for (let x = 0; x <= BUDGET; x++) {
        const lv = left.value[a][x];
        if (lv === -Infinity) continue;
        for (let y = 0; x + y <= BUDGET; y++) {
          const total = lv + right[c][k][y];
          if (total > value[out][x + y]) {
            value[out][x + y] = total;
            from[out][x + y] = x * 2 + a;
          }
        }
      }
    }
    const pick = (b, c) => {
      const x = from[c][b] >> 1;
      const a = from[c][b] & 1;
      return [...left.pick(x, a), ...tables[type].pick(k, b - x, c - a)];
    };
    return { value, pick };
  };

  const keepers = { value: [tables[1].value[0][1], tables[1].value[1][1]], pick: (b, c) => tables[1].pick(1, b, c) };
  let best = null;
  for (let d = LIMITS[2][0]; d <= LIMITS[2][1]; d++) {
    const defence = join(keepers, 2, d);
    for (let m = LIMITS[3][0]; m <= LIMITS[3][1]; m++) {
      const f = 10 - d - m;
      if (f < LIMITS[4][0] || f > LIMITS[4][1]) continue;
      const total = join(join(defence, 3, m), 4, f);
      const value = total.value[1][BUDGET];
      if (value > (best?.value ?? -Infinity)) best = { value, team: total.pick(BUDGET, 1) };
    }
  }
  return best;
}

/**
 * Exact optimum under the FPL rules: 11 players, valid formation, <= £100.0m, max 3 per club, and a
 * x2 captain chosen among players somebody in the league captained. Branch and bound on the club
 * limit: a legal XI must leave out at least one of any four players of the same club.
 * @param {Array<{id, type, club, cost, points, canCaptain}>} pool
 * @returns {{team: Array, totalPoints: number, cost: number} | null}
 */
export function bestGwTeam(pool) {
  const seen = new Set();
  const queue = [];
  const explore = (banned) => {
    const key = [...banned].sort((a, b) => a - b).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    const result = solve(pool.filter((p) => !banned.has(p.id)));
    if (result) queue.push({ ...result, banned });
  };

  explore(new Set());
  while (queue.length) {
    queue.sort((a, b) => a.value - b.value);
    const node = queue.pop();
    const crowded = groupBy(node.team, (p) => p.club).find((g) => g.length > MAX_PER_CLUB);
    if (crowded) {
      for (const p of crowded.slice(0, MAX_PER_CLUB + 1)) explore(new Set([...node.banned, p.id]));
      continue;
    }
    const team = node.team
      .map((p) => ({ ...p, finalPoints: p.isCaptain ? p.points * 2 : p.points }))
      .sort((a, b) => a.type - b.type || b.finalPoints - a.finalPoints);
    return { team, totalPoints: node.value, cost: sum(team, 'cost') };
  }
  return null;
}
