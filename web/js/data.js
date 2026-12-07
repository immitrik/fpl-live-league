// League loading shared by the live page and the stats page.
import { CONFIG } from './config.js';
import { api, loadStandings, mapLimit, ApiError } from './api.js';

export function currentGameweek(bootstrap) {
  const events = bootstrap.events;
  const current = events.find((e) => e.is_current) || [...events].reverse().find((e) => e.finished) || events[0];
  return current.id;
}

/** Standings, every manager's picks for `gw`, and the transfer lists of those who made any. */
export async function loadSquads(leagueId, gw, onStatus) {
  onStatus('Loading league standings…');
  const standings = await loadStandings(leagueId, CONFIG.MAX_MANAGERS);

  const optional = async (promise) => {
    try {
      return await promise;
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 404) console.warn(err);
      return null; // e.g. joined after this gameweek
    }
  };

  const entries = standings.results;
  const picks = new Map();
  let done = 0;
  await mapLimit(entries, CONFIG.CONCURRENCY, async (s) => {
    picks.set(s.entry, await optional(api.picks(s.entry, gw)));
    onStatus(`Loading teams… ${++done}/${entries.length}`);
  });

  onStatus('Loading transfers…');
  const transfers = new Map();
  const movers = entries.filter((s) => {
    const data = picks.get(s.entry);
    return data?.entry_history?.event_transfers > 0 || ['wildcard', 'freehit'].includes(data?.active_chip);
  });
  await mapLimit(movers, CONFIG.CONCURRENCY, async (s) => {
    transfers.set(s.entry, await optional(api.transfers(s.entry)));
  });

  return { standings, picks, transfers };
}
