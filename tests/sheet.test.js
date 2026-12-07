import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestGwTeam } from '../web/js/sheet.js';

let seed = 7;
const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n;

function bruteForce(pool) {
  let best = null;
  const walk = (start, team) => {
    if (team.length === 11) {
      const count = (t) => team.filter((p) => p.type === t).length;
      if (count(1) !== 1 || count(2) < 3 || count(2) > 5 || count(3) < 2 || count(3) > 5) return;
      if (count(4) < 1 || count(4) > 3) return;
      if (team.reduce((s, p) => s + p.cost, 0) > 1000) return;
      if (team.some((p) => team.filter((q) => q.club === p.club).length > 3)) return;
      const captains = team.filter((p) => p.canCaptain).map((p) => p.points);
      if (!captains.length) return;
      const total = team.reduce((s, p) => s + p.points, 0) + Math.max(...captains);
      if (best === null || total > best) best = total;
      return;
    }
    for (let i = start; i <= pool.length - (11 - team.length); i++) walk(i + 1, [...team, pool[i]]);
  };
  walk(0, []);
  return best;
}

test('bestGwTeam matches brute force under budget, club and captain limits', () => {
  const shape = [1, 1, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4];
  for (let round = 0; round < 25; round++) {
    const pool = shape.map((type, i) => ({
      id: i + 1,
      type,
      club: rnd(5),
      cost: 60 + rnd(65),
      points: rnd(16) - 2,
      canCaptain: rnd(4) === 0,
    }));
    const result = bestGwTeam(pool);
    assert.equal(result?.totalPoints ?? null, bruteForce(pool), `round ${round}`);
    if (!result) continue;
    assert.equal(result.team.length, 11);
    assert.equal(new Set(result.team.map((p) => p.id)).size, 11);
    assert.equal(result.team.filter((p) => p.isCaptain).length, 1);
    assert.equal(result.team.reduce((s, p) => s + p.finalPoints, 0), result.totalPoints);
    assert.ok(result.cost <= 1000);
  }
});
