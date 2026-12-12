// backtest-NT (serwer): wpis „Dzień bez trade'a” sesji backtestu w atrapie Notion. Strona ma Typ Backtest, Kierunek NO TRADE, znacznik „[sesja/n<RRRRMMDD>]”, datę dnia NY,
// powód i notatkę w polu „Notatki” (bez nowych pól bazy) i rysunki dnia. Drugie oznaczenie tego samego dnia aktualizuje tę samą stronę, usunięcie idzie do archiwum Notion
// i da się cofnąć, a P&L, saldo i statystyki sesji nie widzą wpisu. Wyłącznie atrapa Notion (testy/atrapa-notion.mjs) i dane syntetyczne.
// [U] 09.12.2026 «tak, zbuduj».
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { rig, trade, session, SID } from './bt-notion-rig.mjs';

export default ({ test, H, assert, ROOT }) => {
  const lib = (f) => import(pathToFileURL(path.join(ROOT, f)).href);
  const NDAY = '2020-01-02';
  // 10:00 NY 02.01.2020
  const T = Date.UTC(2020, 0, 2, 15, 0) / 1000;
  // kształty ważne dla paczki rysowania 0.6.2 (parseDoc przy zapisie do Notion): callout z opisem (dwa punkty) i linia pozioma
  const shape = (id, time, text) => (text
    ? { id, kind: 'callout', text, points: [{ time, price: 9006 }, { time: time + 60, price: 9012 }], style: { color: '#112233', width: 2, textColor: '#ffeedd', fontSize: 14, backgroundColor: '#445566', transparency: 40, text } }
    : { id, kind: 'horizontal-line', points: [{ time, price: 9000 }], style: { color: '#2962ff', width: 1, lineStyle: 0, showPrice: true } });
  const nt = (o = {}) => ({
    id: 'n20200102', kind: 'no-trade', day: NDAY, instrument: 'MNQ', reason: 'be-close', notes: 'be point too close in my opinion', at: T, created: 1000, jEdited: 1000, dEdited: 1000,
    drawings: { v: 1, lib: '0.6.2', at: '2020-01-02T15:00:00.000Z', d: [shape('a', T, 'totd, HTF smt + LTF smt + eq + 30s ifvg'), shape('b', T + 60)] }, notion: { id: null, state: 'pending', error: null }, ...o,
  });
  const noTradeSession = (noTrades, trades = [], o = {}) => ({ ...session(trades), v: 2, noTrades, def: { ...session([]).def, instruments: ['MNQ', 'ES'], from: NDAY }, ...o });
  const pageOf = async (R, id) => (await R.pages()).find((p) => R.text(p, 'Sesja backtestu').endsWith(`/${id}]`));
  const title = (p) => (p.p.Trade.title || []).map((x) => x.text?.content ?? x.plain_text ?? '').join('');

  test('backtest-NT: magazyn zachowuje wpisy dni bez trade\'a i stan wysyłki, który należy do serwera', async () => {
    const { createBacktestStore } = await lib('lib/backtest-store.mjs');
    const store = createBacktestStore({ baseDir: H.tmp(), t: (s) => s, log: () => {} });
    store.save(SID, noTradeSession([nt()]), 0);
    assert.equal(store.read(SID).noTrades.length, 1);
    assert.deepEqual(store.read(SID).noTrades[0].notion, { id: null, state: 'pending', error: null });
    // serwer zapisuje stan wysyłki wpisu bez podbijania wersji
    assert.equal(store.setNotion(SID, 'n20200102', { id: 'strona-1', state: 'sent', error: null, edited: 1000, drawn: 1000 }), true);
    assert.equal(store.read(SID).rev, 1);
    // zapis z przeglądarki, która nie zna jeszcze id strony, nie kasuje stanu; kopiowane z przeglądarki id strony wpisu nieznanego serwerowi też jest zerowane
    store.save(SID, noTradeSession([nt({ notion: { id: 'cudze', state: 'sent', error: null } }), nt({ id: 'n20200103', day: '2020-01-03', notion: { id: 'cudze', state: 'sent', error: null } })]), 1);
    const d = store.read(SID);
    assert.equal(d.noTrades[0].notion.id, 'strona-1');
    assert.deepEqual(d.noTrades[1].notion, { id: null, state: 'pending', error: null });
    // lista sesji i źródło statystyk: wpisy są policzone osobno, a trade'y nietknięte
    const ls = store.list().find((x) => x.id === SID);
    assert.equal(ls.noTrades, 2);
    assert.equal(ls.trades, 0);
    const fs = store.forStats([SID]).sessions[0];
    assert.equal(fs.trades.length, 0);
    assert.equal(fs.noTrades.length, 2);
    assert.ok(fs.noTrades.every((x) => !('drawings' in x)), 'bez migawek rysunków w statystykach');
  });

  test('backtest-NT: wysyłka tworzy stronę NO TRADE z datą dnia NY, znacznikiem sesji, powodem i notatką w Notatkach, rysunkami; trade\'y sesji dalej idą jak dotąd', async () => {
    const R = await rig(H, assert, ROOT, 5731);
    try {
      R.store.save(SID, noTradeSession([nt()], [trade(1, { day: '2020-01-03', entryT: T + 86400, exitT: T + 86700, instrument: 'NQ' })]), 0);
      const res = await R.sync.push({ sessionId: SID });
      assert.deepEqual([res.sent, res.failed.length, res.pending], [2, 0, 0], JSON.stringify(res.failed));
      const p = await pageOf(R, 'n20200102');
      assert.ok(p, 'strona wpisu dnia bez trade\'a');
      assert.equal(p.p.Typ.select.name, 'Backtest');
      assert.equal(p.p.Kierunek.select.name, 'NO TRADE');
      assert.equal(p.p.Instrument.select.name, 'MNQ');
      assert.equal(title(p), 'Backtest MNQ NO TRADE 2020-01-02');
      assert.equal(p.p.Data.date.start.slice(0, 10), NDAY, 'data = dzień z powtórki (czas NY)');
      assert.equal(R.text(p, 'Sesja backtestu'), `CPI 2024 [${SID}/n20200102]`);
      assert.equal(R.text(p, 'Notatki'), 'Dzień bez trade\'a: BE za blisko.\nbe point too close in my opinion');
      assert.equal(p.p.R?.number ?? null, null);
      assert.equal(p.p['P&L $']?.number ?? null, null);
      assert.equal(p.p.Setup?.select ?? null, null);
      assert.equal(p.p['Powód']?.select ?? null, null, 'pole „Powód” z własną listą opcji zostaje puste: schemat bazy bez zmian');
      const dw = JSON.parse(R.text(p, 'Rysunki'));
      assert.deepEqual(dw.d.map((x) => x.id), ['a', 'b']);
      assert.equal(dw.d[0].text, 'totd, HTF smt + LTF smt + eq + 30s ifvg');
      const doc = R.store.read(SID);
      assert.equal(doc.noTrades[0].notion.state, 'sent');
      assert.equal(doc.noTrades[0].notion.id, p.id);
      assert.equal(doc.trades[0].notion.state, 'sent');
      assert.equal(doc.rev, 1, 'wysyłka nie podbija wersji pliku');
      assert.deepEqual(await R.A.get('/__test/violations'), []);
      // drugi przebieg niczego nie dubluje
      const again = await R.sync.push({ sessionId: SID });
      assert.deepEqual([again.sent, again.skipped], [0, 2]);
      assert.equal((await R.pages()).length, 2);
    } finally { R.A.stop(); }
  });

  test('backtest-NT: drugie oznaczenie tego samego dnia aktualizuje tę samą stronę (PATCH), rysunki idą ponownie tylko po zmianie', async () => {
    const R = await rig(H, assert, ROOT, 5732);
    try {
      R.store.save(SID, noTradeSession([nt()]), 0);
      await R.sync.push({ sessionId: SID });
      const first = await pageOf(R, 'n20200102');
      const posts = R.calls.filter((c) => c === 'POST /v1/pages').length;
      R.edit((d) => { Object.assign(d.noTrades[0], { reason: 'no-setup', notes: 'jednak brak setupu', jEdited: 5000 }); });
      const r2 = await R.sync.push({ sessionId: SID });
      assert.deepEqual([r2.sent, r2.failed.length], [1, 0], JSON.stringify(r2.failed));
      assert.equal(R.calls.filter((c) => c === 'POST /v1/pages').length, posts, 'bez drugiej strony');
      const p = await pageOf(R, 'n20200102');
      assert.equal(p.id, first.id);
      assert.equal(R.text(p, 'Notatki'), 'Dzień bez trade\'a: Brak setupu.\njednak brak setupu');
      assert.equal(R.text(p, 'Rysunki'), R.text(first, 'Rysunki'), 'rysunki bez zmian');
      // zmiana rysunków (dEdited) wysyła je ponownie na tę samą stronę
      R.edit((d) => { d.noTrades[0].drawings.d.push(shape('c', T + 120)); d.noTrades[0].dEdited = 9000; });
      await R.sync.push({ sessionId: SID });
      const p3 = await pageOf(R, 'n20200102');
      assert.deepEqual(JSON.parse(R.text(p3, 'Rysunki')).d.map((x) => x.id), ['a', 'b', 'c']);
      assert.equal((await R.pages()).length, 1);
    } finally { R.A.stop(); }
  });

  test('backtest-NT: utracona odpowiedź POST nie dubluje strony dnia bez trade\'a (znacznik sesji)', async () => {
    const R = await rig(H, assert, ROOT, 5733);
    try {
      R.store.save(SID, noTradeSession([nt()]), 0);
      let once = true;
      R.fault = (m, p) => (m === 'POST' && p === '/v1/pages' && once ? ((once = false), 'after-lost') : null);
      const r1 = await R.sync.push({ sessionId: SID });
      assert.equal(r1.sent, 0);
      assert.equal((await R.pages()).length, 1, 'strona powstała mimo zerwanej odpowiedzi');
      R.fault = null;
      R.clock += 60_000;
      const r2 = await R.sync.push({ sessionId: SID });
      assert.deepEqual([r2.sent, r2.failed.length], [1, 0], JSON.stringify(r2.failed));
      assert.equal((await R.pages()).length, 1, 'bez drugiej strony');
      assert.equal(R.store.read(SID).noTrades[0].notion.state, 'sent');
    } finally { R.A.stop(); }
  });

  test('backtest-NT: usunięcie wpisu archiwizuje stronę w Notion, Cofnij ją przywraca, wysyłka pomija wpis w trakcie usuwania', async () => {
    const R = await rig(H, assert, ROOT, 5734);
    try {
      R.store.save(SID, noTradeSession([nt(), nt({ id: 'n20200103', day: '2020-01-03', reason: 'other', notes: 'x' })]), 0);
      await R.sync.push({ sessionId: SID });
      const page = await pageOf(R, 'n20200102');
      const out = await R.sync.trashTrade({ sessionId: SID, tradeId: 'n20200102' });
      assert.deepEqual([out.ok, out.trashed, out.pageId], [true, true, page.id]);
      const rows = (await R.data.getPayload(true)).data.trades;
      assert.ok(!rows.some((r) => r._id === page.id), 'strona w koszu Notion nie wraca w danych');
      // sesja jeszcze ma wpis (przeglądarka usuwa go po odpowiedzi serwera): wysyłka go nie tworzy od nowa
      const res = await R.sync.push({ sessionId: SID, all: true });
      assert.equal(res.failed.length, 0);
      assert.equal((await R.A.get('/__test/pages?ds=trades')).filter((p) => R.text(p, 'Sesja backtestu').endsWith('/n20200102]')).length, 1, 'bez nowej strony');
      // przeglądarka zapisuje sesję bez wpisu
      R.edit((d) => { d.noTrades = d.noTrades.filter((x) => x.id !== 'n20200102'); });
      const back = await R.sync.untrashTrade({ sessionId: SID, tradeId: 'n20200102' });
      assert.deepEqual([back.ok, back.restored, back.pageId], [true, true, page.id]);
      assert.equal(back.inSession, false);
      const ledger = R.store.ledgerGet(SID, 'n20200102', { restored: true });
      assert.equal(ledger.trade.id, 'n20200102', 'kopia wpisu z rysunkami w księdze');
      assert.equal(ledger.trade.drawings.d.length, 2);
      const rows2 = (await R.data.getPayload(true)).data.trades;
      assert.ok(rows2.some((r) => r._id === page.id), 'strona wróciła z kosza');
      // wpis bez strony w Notion (niewysłany) usuwa się tylko lokalnie
      R.edit((d) => { d.noTrades.push(nt({ id: 'n20200106', day: '2020-01-06', notion: { id: null, state: 'pending', error: null } })); });
      const loc = await R.sync.trashTrade({ sessionId: SID, tradeId: 'n20200106' });
      assert.deepEqual([loc.ok, loc.trashed], [true, false]);
      await assert.rejects(R.sync.trashTrade({ sessionId: SID, tradeId: 'x2020' }), /numer/);
      await assert.rejects(R.sync.trashTrade({ sessionId: SID, tradeId: 'n20991231' }), /Nie ma takiego/);
    } finally { R.A.stop(); }
  });

  test('backtest-NT: R1/P1: ponowne oznaczenie dnia po usunięciu wpisu trafia do Notion jako nowa strona, stara zostaje w archiwum', async () => {
    const R = await rig(H, assert, ROOT, 5737);
    try {
      R.store.save(SID, noTradeSession([nt()]), 0);
      await R.sync.push({ sessionId: SID });
      const first = await pageOf(R, 'n20200102');
      // usunięcie: strona do archiwum, przeglądarka zapisuje sesję bez wpisu (bez Cofnij)
      await R.sync.trashTrade({ sessionId: SID, tradeId: 'n20200102' });
      R.edit((d) => { d.noTrades = []; });
      // ponowne oznaczenie tego samego dnia: nowy wpis o tym samym numerze, bez stanu Notion
      R.edit((d) => { d.noTrades.push(nt({ notes: 'oznaczone ponownie', created: 9000, jEdited: 9000, notion: { id: null, state: 'pending', error: null } })); });
      assert.equal(R.sync.pending(SID), 1);
      const res = await R.sync.push({ sessionId: SID });
      assert.deepEqual([res.sent, res.failed.length, res.pending], [1, 0, 0], JSON.stringify(res));
      const rows = await R.A.get('/__test/pages?ds=trades');
      const mine = rows.filter((p) => R.text(p, 'Sesja backtestu').endsWith('/n20200102]'));
      assert.equal(mine.length, 2, 'stara strona w archiwum i nowa strona');
      const fresh = mine.find((p) => p.id !== first.id);
      // zapytanie Notion pomija strony w koszu: aktywna jest tylko nowa strona, stara została w archiwum
      const live = (await R.data.getPayload(true)).data.trades.map((r) => r._id);
      assert.ok(fresh && live.includes(fresh.id), 'nowa strona jest aktywna');
      assert.ok(!live.includes(first.id), 'stara strona została w archiwum');
      assert.equal(R.text(fresh, 'Notatki'), 'Dzień bez trade\'a: BE za blisko.\noznaczone ponownie');
      const doc = R.store.read(SID);
      assert.deepEqual([doc.noTrades[0].notion.state, doc.noTrades[0].notion.id], ['sent', fresh.id]);
      assert.equal(R.sync.pending(SID), 0);
    } finally { R.A.stop(); }
  });

  test('backtest-NT: P3: zwolniona księga nie przywraca strony z archiwum (restore po zapisie sesji bez wpisu), kopia zostaje w released/', async () => {
    const R = await rig(H, assert, ROOT, 5739);
    try {
      R.store.save(SID, noTradeSession([nt()]), 0);
      await R.sync.push({ sessionId: SID });
      const first = await pageOf(R, 'n20200102');
      await R.sync.trashTrade({ sessionId: SID, tradeId: 'n20200102' });
      R.edit((d) => { d.noTrades = []; });
      R.edit((d) => { d.noTrades.push(nt({ created: 9000, jEdited: 9000, notion: { id: null, state: 'pending', error: null } })); });
      await R.sync.push({ sessionId: SID });
      // zapis sesji bez wpisu i bez trashTrade (spreparowany), potem restore
      R.edit((d) => { d.noTrades = []; });
      await assert.rejects(R.sync.untrashTrade({ sessionId: SID, tradeId: 'n20200102' }), /Nie ma usuniętego/);
      const live = (await R.data.getPayload(true)).data.trades.map((r) => r._id);
      assert.ok(!live.includes(first.id), 'strona zwolnionej kopii zostaje w archiwum');
      const rel = path.join(R.dir, 'chart-data', 'backtest', 'removed-trades', 'released');
      assert.ok(readdirSync(rel).some((f) => f.startsWith(`${SID}-n20200102-`)), 'kopia z rysunkami zostaje w released/');
      assert.equal(R.store.ledgerGet(SID, 'n20200102', { restored: true }), null);
    } finally { R.A.stop(); }
  });

  test('backtest-NT: R13/P4: zablokowany katalog released/ nie psuje zapisu sesji: zapis zwraca rev, księga jest zwolniona, wysyłka idzie', async () => {
    const R = await rig(H, assert, ROOT, 5740);
    try {
      R.store.save(SID, noTradeSession([nt()]), 0);
      await R.sync.push({ sessionId: SID });
      await R.sync.trashTrade({ sessionId: SID, tradeId: 'n20200102' });
      R.edit((d) => { d.noTrades = []; });
      // „released” jako zwykły plik: mkdir i rename zawodzą, zostaje usunięcie wpisu z bieżącej księgi
      writeFileSync(path.join(R.dir, 'chart-data', 'backtest', 'removed-trades', 'released'), 'x');
      const out = R.edit((d) => { d.noTrades.push(nt({ created: 9000, jEdited: 9000, notion: { id: null, state: 'pending', error: null } })); });
      assert.equal(typeof out.rev, 'number', 'zapis zwraca rev mimo błędu zwalniania');
      assert.equal(R.store.ledgerIds(SID).size, 0);
      const res = await R.sync.push({ sessionId: SID });
      assert.equal(res.sent, 1, JSON.stringify(res));
    } finally { R.A.stop(); }
  });

  test('backtest-NT: P2: magazyn odrzuca wpisy dni z cudzym id, z dniem niezgodnym z id i duplikaty, a stan wysyłki bierze tylko z wpisów dni', async () => {
    const R = await rig(H, assert, ROOT, 5738);
    try {
      R.store.save(SID, noTradeSession([nt()], [trade(1)]), 0);
      await R.sync.push({ sessionId: SID });
      const tradeNotion = R.store.read(SID).trades[0].notion;
      // R14 (przegląd e7cb053): id strony wpisu zapamiętane po pierwszym pushu, nie odczytane z tego samego pliku po zapisie
      const ntPageId = R.store.read(SID).noTrades[0].notion.id;
      assert.ok(ntPageId);
      assert.equal(tradeNotion.state, 'sent');
      // spreparowany zapis: wpis o id trade'a, wpis z dniem niezgodnym z id, duplikat i wpis bez id
      R.edit((d) => {
        d.noTrades.push({ id: 't1', kind: 'no-trade', day: NDAY, instrument: 'NQ', jEdited: 99999999, notion: { id: 'cudze', state: 'sent', error: null } });
        d.noTrades.push(nt({ id: 'n20200103', day: '2020-01-09' }));
        d.noTrades.push(nt({ notes: 'duplikat' }));
        d.noTrades.push({ kind: 'no-trade', day: NDAY });
      });
      const d = R.store.read(SID);
      assert.deepEqual(d.noTrades.map((x) => x.id), ['n20200102'], 'zostaje jeden wpis dnia');
      assert.equal(d.noTrades[0].notion.id, ntPageId, 'stan wysyłki wpisu dnia z poprzedniego pliku sesji');
      assert.equal(d.noTrades[0].notion.state, 'sent');
      assert.deepEqual(d.trades[0].notion, tradeNotion, 'stan trade\'a nietknięty');
    } finally { R.A.stop(); }
  });

  test('backtest-NT: wpis dnia bez trade\'a nie wchodzi do statystyk Backtestu ani do liczby niewysłanych trade\'ów, ale niewysłany wpis liczy się do licznika wysyłki', async () => {
    const R = await rig(H, assert, ROOT, 5735);
    try {
      R.store.save(SID, noTradeSession([nt()], [trade(1, { day: '2020-01-03', entryT: T + 86400, exitT: T + 86700 })]), 0);
      assert.equal(R.sync.pending(SID), 2, 'trade i wpis czekają na wysyłkę');
      await R.sync.push({ sessionId: SID });
      assert.equal(R.sync.pending(SID), 0);
      // dashboard: strona NO TRADE nie jest trade'em do statystyk (counted = false), a w statystykach Backtestu nie ma jej wśród trade'ów
      const S = await lib('public/js/stats.js');
      const B = await lib('public/js/bt-staty.js');
      const rows = S.normalizeTrades((await R.data.getPayload(true)).data.trades);
      const nTrade = rows.find((x) => x.dir === 'NO TRADE');
      assert.ok(nTrade, 'strona dnia bez trade\'a w danych dashboardu');
      assert.equal(nTrade.counted, false);
      assert.equal(nTrade.typ, 'Backtest');
      assert.deepEqual(S.parseBtSession(nTrade.btSession), { name: 'CPI 2024', sessionId: SID, tradeId: 'n20200102' });
      const merged = B.mergeBacktest(rows, [R.store.forStats([SID]).sessions[0]]);
      // atrapa ma też własne trade'y Backtest z danych wzorcowych: liczy się tylko ta sesja
      const mine = merged.filter((x) => x.session === SID);
      assert.equal(mine.length, 1, 'tylko prawdziwy trade');
      assert.equal(mine[0].id, 't1');
      assert.ok(!merged.some((x) => x.dir === 'NO TRADE'), 'dzień bez trade\'a nie jest trade\'em w statystykach');
    } finally { R.A.stop(); }
  });

  test('backtest-NT: strona dnia bez trade\'a jest chroniona przed usunięciem z dziennika (należy do sesji), a trasy przyjmują numer wpisu', async () => {
    const R = await rig(H, assert, ROOT, 5736);
    try {
      R.store.save(SID, noTradeSession([nt()]), 0);
      assert.equal(R.store.sessionTrade(SID, 'n20200102').id, 'n20200102');
      assert.equal(R.store.sessionTrade(SID, 'n20200109'), null);
      const { MARKER_RE } = await lib('lib/backtest-sync.mjs');
      assert.deepEqual(MARKER_RE.exec(`CPI 2024 [${SID}/n20200102]`).slice(1), [SID, 'n20200102']);
      assert.ok(MARKER_RE.exec(`CPI 2024 [${SID}/t12]`));
      assert.equal(MARKER_RE.exec(`CPI 2024 [${SID}/x12]`), null);
      const src = readFileSync(path.join(ROOT, 'public/js/stats.js'), 'utf8');
      assert.ok(src.includes('([tn]\\d{1,9})'), 'parseBtSession rozpoznaje te same numery co serwer');
    } finally { R.A.stop(); }
  });
};
