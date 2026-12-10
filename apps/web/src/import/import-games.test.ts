import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchChessCom, fetchLichess, fromChessCom, fromLichess, newOnly, spentFromClocks, ImportError, type LichessGame } from './import-games.ts';

const lichessGame = (over: Partial<LichessGame> = {}): LichessGame => ({
  id: 'abcd1234', variant: 'standard', speed: 'blitz', createdAt: 1_700_000_000_000, lastMoveAt: 1_700_000_100_000, status: 'mate',
  players: { white: { user: { name: 'KhalilChess', id: 'khalilchess' } }, black: { user: { name: 'Opp', id: 'opp' } } },
  winner: 'black', moves: 'f3 e5 g4 Qh4#', clock: { initial: 180, increment: 2 },
  clocks: [18003, 18003, 17803, 17503], ...over,
});

test('Lichess game → archive record: my side under my site name, result, reason, thinking time', () => {
  const r = fromLichess(lichessGame(), 'khalilchess', 'خليل')!;
  assert.equal(r.id, 'lichess:abcd1234');
  assert.deepEqual(r.names, { w: 'خليل', b: 'Opp' });
  assert.deepEqual(r.humans, ['w']);
  assert.deepEqual(r.moves, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  assert.deepEqual(r.result, { score: '0-1', winner: 'b', reason: 'checkmate', reasonText: 'كش مات' });
  assert.equal(r.tc, '3+2');
  assert.equal(r.status, 'pending');
  assert.deepEqual(r.spentMs, [1970, 1970, 4000, 7000]);
  assert.equal(r.source.url, 'https://lichess.org/abcd1234');
  // Not mine, a variant, or aborted: skipped.
  assert.equal(fromLichess(lichessGame(), 'someoneelse', 'x'), null);
  assert.equal(fromLichess(lichessGame({ variant: 'chess960' }), 'khalilchess', 'x'), null);
  assert.equal(fromLichess(lichessGame({ status: 'aborted' }), 'khalilchess', 'x'), null);
  assert.equal(fromLichess(lichessGame({ moves: 'e4 Ke7 Kxx' }), 'khalilchess', 'x'), null, 'illegal moves are refused');
  // Draw by stalemate reads the real reason from the final position; no clocks, no times.
  const d = fromLichess(lichessGame({ status: 'draw', winner: undefined, clocks: undefined, moves: 'e4 e5' }), 'khalilchess', 'خليل')!;
  assert.equal(d.result.score, '1/2-1/2'); assert.equal(d.spentMs, undefined);
});

const pgn = `[Event "Live Chess"]
[Site "Chess.com"]
[UTCDate "2026.12.01"]
[UTCTime "10:00:00"]
[White "Sara"]
[Black "KhalilC"]
[Result "1-0"]
[TimeControl "300"]

1. e4 {[%clk 0:05:00]} 1... e5 {[%clk 0:04:58]} 2. Bc4 {[%clk 0:04:55]} 2... Nc6 {[%clk 0:04:50]} 3. Qh5 {[%clk 0:04:50]} 3... Nf6 {[%clk 0:04:20]} 4. Qxf7# {[%clk 0:04:48]} 1-0`;
const ccGame = { url: 'https://www.chess.com/game/live/123456', uuid: 'u-123', pgn, time_control: '300', time_class: 'blitz', end_time: 1_764_583_500, rules: 'chess', white: { username: 'Sara', result: 'win' }, black: { username: 'KhalilC', result: 'checkmated' } };

test('Chess.com game → archive record, with thinking time from the PGN clocks', () => {
  const r = fromChessCom(ccGame, 'khalilc', 'خليل')!;
  assert.equal(r.id, 'chesscom:u-123');
  assert.deepEqual(r.names, { w: 'Sara', b: 'خليل' });
  assert.deepEqual(r.humans, ['b']);
  assert.equal(r.moves.length, 7); assert.equal(r.moves[6], 'h5f7');
  assert.deepEqual(r.result, { score: '1-0', winner: 'w', reason: 'checkmate', reasonText: 'كش مات' });
  assert.equal(r.tc, '5+0');
  assert.deepEqual(r.spentMs, [0, 2000, 5000, 8000, 5000, 30000, 2000]);
  assert.equal(r.startedAt, Date.UTC(2026, 11, 1, 10));
  assert.equal(fromChessCom({ ...ccGame, rules: 'chess960' }, 'khalilc', 'x'), null);
  const daily = fromChessCom({ ...ccGame, time_control: '1/259200', white: { username: 'Sara', result: 'agreed' }, black: { username: 'KhalilC', result: 'agreed' } }, 'khalilc', 'x')!;
  assert.equal(daily.tc, 'none'); assert.equal(daily.result.score, '1/2-1/2'); assert.equal(daily.result.reason, 'agreement'); assert.equal(daily.spentMs, undefined);
});

test('clock arithmetic and de-duplication', () => {
  assert.deepEqual(spentFromClocks([60000, 59000, 58000], 60000, 1000), [1000, 2000, 3000]);
  assert.equal(spentFromClocks([60000, null], 60000, 0), undefined);
  const a = fromLichess(lichessGame(), 'khalilchess', 'خليل')!;
  assert.deepEqual(newOnly([a], new Set(['lichess:abcd1234'])), []);
});

test('fetching: one Lichess request (NDJSON, my games only), Chess.com months newest first and serially', async () => {
  const calls: string[] = [];
  let inFlight = 0, maxInFlight = 0;
  const http = (async (url: string) => {
    calls.push(url); inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5)); inFlight--;
    if (url.toLowerCase().includes('lichess.org/api/games/user/khalilchess')) return new Response([JSON.stringify(lichessGame()), JSON.stringify(lichessGame({ id: 'v1', variant: 'atomic' })), JSON.stringify(lichessGame({ id: 'g2' }))].join('\n'));
    if (url.includes('lichess.org/api/games/user/')) return new Response('', { status: 404 });
    if (url.endsWith('/khalilc/games/archives')) return Response.json({ archives: ['https://api.chess.com/pub/player/khalilc/games/2026/11', 'https://api.chess.com/pub/player/khalilc/games/2026/12'] });
    if (url.endsWith('/2026/12')) return Response.json({ games: [ccGame] });
    if (url.endsWith('/2026/11')) return Response.json({ games: [{ ...ccGame, uuid: 'u-old', end_time: 1_762_000_000 }] });
    if (url.includes('/slow/')) return new Response('', { status: 429 });
    return new Response('', { status: 404 });
  }) as typeof fetch;
  const li = await fetchLichess('KhalilChess', { max: 10, myName: 'خليل', http });
  assert.deepEqual(li.map((r) => r.id), ['lichess:abcd1234', 'lichess:g2']);
  assert.match(calls[0]!, /clocks=true/);
  await assert.rejects(fetchLichess('nobody', { max: 5, myName: 'x', http }), (e: unknown) => e instanceof ImportError && e.code === 'not-found');
  const cc = await fetchChessCom('KhalilC', { max: 2, myName: 'خليل', http });
  assert.deepEqual(cc.map((r) => r.id), ['chesscom:u-123', 'chesscom:u-old']);
  assert.ok(calls.indexOf('https://api.chess.com/pub/player/khalilc/games/2026/12') < calls.indexOf('https://api.chess.com/pub/player/khalilc/games/2026/11'));
  assert.equal(maxInFlight, 1, 'never more than one request at a time');
  const one = await fetchChessCom('KhalilC', { max: 1, myName: 'خليل', http });
  assert.equal(one.length, 1);
  await assert.rejects(fetchChessCom('slow', { max: 1, myName: 'x', http: (async () => new Response('', { status: 429 })) as typeof fetch }), (e: unknown) => e instanceof ImportError && e.code === 'rate-limited');
});

test('one bad game or one failed month does not stop the import', async () => {
  const base = 'https://api.chess.com/pub/player/khalilc/games';
  const bad = { ...ccGame, uuid: 'bad', pgn: '1. e4 e5 2. Qxf7 *', end_time: ccGame.end_time + 50 };
  const broken = { ...ccGame, uuid: 'broken', white: null, end_time: ccGame.end_time + 60 } as unknown;
  const http = (async (url: string) => {
    if (url === `${base}/archives`) return Response.json({ archives: [`${base}/2026/10`, `${base}/2026/11`, `${base}/2026/12`] });
    if (url === `${base}/2026/12`) return new Response('oops', { status: 500 });
    if (url === `${base}/2026/11`) return Response.json({ games: [broken, bad, ccGame] });
    if (url === `${base}/2026/10`) return new Response('not json', { status: 200 });
    return new Response('', { status: 404 });
  }) as typeof fetch;
  const skips: string[] = [];
  const got = await fetchChessCom('KhalilC', { max: 10, myName: 'خليل', http, onSkip: (w) => skips.push(w) });
  assert.deepEqual(got.map((r) => r.id), ['chesscom:u-123']);
  assert.deepEqual(skips.sort(), ['game', 'month', 'month']);

  // Asked to slow down after some games were found: keep them.
  let n = 0;
  const slow = (async (url: string) => {
    if (url === `${base}/archives`) return Response.json({ archives: [`${base}/2026/11`, `${base}/2026/12`] });
    return n++ === 0 ? Response.json({ games: [ccGame] }) : new Response('', { status: 429 });
  }) as typeof fetch;
  assert.equal((await fetchChessCom('KhalilC', { max: 10, myName: 'خليل', http: slow })).length, 1);

  // Lichess: a broken line is skipped, the rest is read.
  const li = (async () => new Response(`{not json}\n${JSON.stringify({ id: 'x', variant: 'standard', status: 'mate', createdAt: 1, players: { white: { user: { id: 'me', name: 'Me' } }, black: { user: { id: 'o', name: 'O' } } }, moves: 'f3 e5 g4 Qh4#', winner: 'black' })}\n`)) as typeof fetch;
  const lskips: string[] = [];
  const lg = await fetchLichess('me', { max: 5, myName: 'خليل', http: li, onSkip: (w) => lskips.push(w) });
  assert.equal(lg.length, 1); assert.deepEqual(lskips, ['game']);
});
