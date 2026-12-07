// "Full stats" page: the complete per-gameweek tables.
import { CONFIG } from './config.js';
import { api } from './api.js';
import { currentGameweek, loadSquads } from './data.js';
import { buildContext } from './scoring.js';
import { buildSheet } from './sheet.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const params = new URLSearchParams(location.search);
const numeric = (v) => (v && /^\d+$/.test(String(v)) ? Number(v) : null);
const state = {
  leagueId: numeric(params.get('league') || CONFIG.DEFAULT_LEAGUE_ID),
  gw: numeric(params.get('gw')),
  currentGw: null,
  bootstrap: null,
};

function setStatus(text, kind = 'info') {
  const el = $('#status');
  el.textContent = text || '';
  el.dataset.kind = kind;
  el.hidden = !text;
}

function writeParams() {
  const p = new URLSearchParams({ league: state.leagueId });
  if (state.gw !== state.currentGw) p.set('gw', state.gw);
  history.replaceState(null, '', `?${p}`);
  $('#live-link').href = `./?${p}`;
}

async function load() {
  $('#gw-select').disabled = $('#refresh-btn').disabled = true;
  try {
    setStatus('Loading FPL data…');
    state.bootstrap = await api.bootstrap();
    state.currentGw = currentGameweek(state.bootstrap);
    state.gw ??= state.currentGw;
    writeParams();
    $('#gw-select').innerHTML = state.bootstrap.events
      .filter((e) => e.id <= state.currentGw)
      .map((e) => `<option value="${e.id}" ${e.id === state.gw ? 'selected' : ''}>GW ${e.id}</option>`)
      .join('');

    const squads = await loadSquads(state.leagueId, state.gw, setStatus);
    const [live, fixtures] = await Promise.all([api.live(state.gw), api.fixtures(state.gw)]);
    const ctx = buildContext(state.bootstrap, live, fixtures, state.gw);
    const sheet = buildSheet({
      bootstrap: state.bootstrap,
      ctx,
      standings: squads.standings.results,
      picks: squads.picks,
      transfers: squads.transfers,
      gw: state.gw,
    });
    render(sheet, squads.standings.league?.name || `League ${state.leagueId}`);
    setStatus(squads.standings.truncated ? `Showing the top ${CONFIG.MAX_MANAGERS} managers of this league.` : '');
  } catch (err) {
    console.error(err);
    setStatus(`Could not load data: ${err.message}`, 'error');
    $('#stats-view').querySelectorAll('.panel > div').forEach((el) => (el.innerHTML = ''));
  } finally {
    $('#gw-select').disabled = $('#refresh-btn').disabled = false;
  }
}

// ---------------------------------------------------------------- rendering

const money = (tenths) => (tenths == null ? '—' : (tenths / 10).toFixed(1));
const NUMERIC = true;

/** columns: [header, row -> value, isNumeric]. Values are escaped here. */
function table(columns, rows, { empty = 'No data', rowClass = () => '', foot = '' } = {}) {
  if (!rows.length) return `<p class="muted small">${empty}</p>`;
  const cls = (num) => (num ? ' class="num"' : '');
  return `<div class="table-wrap"><table class="compact">
    <thead><tr>${columns.map(([h, , num]) => `<th${cls(num)}>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows
      .map((r) => `<tr class="${rowClass(r)}">${columns.map(([, cell, num]) => `<td${cls(num)}>${esc(cell(r))}</td>`).join('')}</tr>`)
      .join('')}</tbody>
    ${foot ? `<tfoot>${foot}</tfoot>` : ''}
  </table></div>`;
}

const footRow = (label, value, span) =>
  `<tr class="strong"><td class="num" colspan="${span}">${label}</td><td class="num">${esc(value)}</td></tr>`;

function render(sheet, leagueName) {
  $('#league-name').textContent = leagueName;
  document.title = `${leagueName} · Full stats`;
  $('#updated').textContent = `GW ${state.gw} · loaded ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

  const name = ['Name', (r) => r.name];
  const pos = ['Pos', (r) => r.pos];
  const team = ['Team', (r) => r.team];
  const price = ['Price', (r) => money(r.cost), NUMERIC];
  const points = ['Points', (r) => r.points, NUMERIC];
  const owners = ['Owner', (r) => r.owners, NUMERIC];
  const owner = ['Owner', (r) => r.owner];
  const entryName = ['Entry Name', (r) => r.entryName];
  const nameIn = ['Name_In', (r) => r.nameIn];
  const nameOut = ['Name_Out', (r) => r.nameOut];
  const noTransfers = { empty: 'No transfers this gameweek.' };

  $('#squads').innerHTML = sheet.squads
    .map(
      (s) => `<div><h3>${esc(s.owner)}. Team ${esc(s.entryName)}</h3>${table(
        [name, pos, team, ['Status', (r) => r.status], ['Table Points', (r) => r.tablePoints, NUMERIC], points],
        s.rows,
        {
          rowClass: (r) => (r.status === 'SUB' ? 'benched' : ''),
          foot: `<tr class="strong"><td class="num" colspan="4">SUM</td><td class="num">${s.total}</td><td></td></tr>`,
        },
      )}</div>`,
    )
    .join('');

  $('#gw-standings').innerHTML = table(
    [['rank', (r) => r.rank, NUMERIC], owner, ['Table Points', (r) => r.tablePoints, NUMERIC]],
    sheet.gwStandings,
    { foot: footRow('Average', sheet.average.toFixed(1), 2) },
  );

  $('#transfer-list').innerHTML = table(
    [nameIn, nameOut, ['event', (r) => r.event, NUMERIC], owner],
    sheet.transfers,
    noTransfers,
  );

  $('#team-value').innerHTML = table(
    [
      owner,
      entryName,
      ['Value', (r) => money(r.value), NUMERIC],
      ['Bank', (r) => money(r.bank), NUMERIC],
      ['Transfers', (r) => r.transfers, NUMERIC],
      ['Transfers Cost', (r) => r.cost, NUMERIC],
    ],
    sheet.teamValue,
  );

  $('#transfer-impact').innerHTML = table(
    [
      owner,
      entryName,
      ['Net Points', (r) => r.net, NUMERIC],
      ['Transfers Cost', (r) => r.cost, NUMERIC],
      ['Final Net', (r) => r.finalNet, NUMERIC],
    ],
    sheet.impact,
    noTransfers,
  );

  $('#transfer-detail').innerHTML = table(
    [
      owner,
      nameIn,
      ['Points_In', (r) => r.pointsIn, NUMERIC],
      nameOut,
      ['Points_Out', (r) => r.pointsOut, NUMERIC],
      ['Net Points', (r) => r.net, NUMERIC],
    ],
    sheet.detail,
    noTransfers,
  );

  $('#differentials').innerHTML = table([name, pos, team, price, points, ['Owners', (r) => r.owners, NUMERIC]], sheet.differentials, {
    empty: 'No differentials this gameweek.',
  });

  $('#players').innerHTML = Object.entries(sheet.playerStats)
    .map(([position, list]) => `<div><h3>${position} Stats</h3>${table([name, price, owners, points], list)}</div>`)
    .join('');

  $('#captains').innerHTML = table([name, owners], sheet.captains);
  $('#top-players').innerHTML = table(
    [pos, name, team, ['Table Points', (r) => r.tablePoints, NUMERIC]],
    sheet.topPlayers,
  );
  $('#team-stats').innerHTML = table([team, owners], sheet.teamStats);
  $('#bench').innerHTML = table([['points', (r) => r.points, NUMERIC], ['Name', (r) => r.name]], sheet.bench);
  $('#chips').innerHTML = table([['Chip', (r) => r.chip], owner], sheet.chips, { empty: 'No chips played this gameweek.' });

  const best = sheet.bestTeam;
  $('#totw').innerHTML = best
    ? `${table(
        [['Name', (r) => (r.isCaptain ? `${r.name} (C)` : r.name)], pos, team, price, points, ['Final Points', (r) => r.finalPoints, NUMERIC]],
        best.team,
      )}<div class="detail-foot"><span>Total Points: <strong>${best.totalPoints}</strong></span><span>Total Price: <strong>${money(best.cost)}</strong></span></div>`
    : '<p class="muted small">Not enough data yet.</p>';
}

if (state.leagueId) {
  $('#stats-view').hidden = false;
  $('#gw-select').addEventListener('change', (e) => {
    state.gw = Number(e.target.value);
    load();
  });
  $('#refresh-btn').addEventListener('click', load);
  load();
} else {
  $('#no-league').hidden = false;
}
