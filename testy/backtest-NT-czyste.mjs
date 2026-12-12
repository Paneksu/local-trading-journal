// backtest-NT: „Dzień bez trade'a” w powtórce Backtestu, część czysta (public/js/bt-notrade.js) i model sesji: wpis dnia bez wejścia leży w osobnej tablicy
// `noTrades`, więc nie wchodzi do P&L, salda, equity, historii pozycji, MAE/MFE ani statystyk trade'ów. Dane syntetyczne, bez sieci.
// [U] 09.12.2026 «tak, zbuduj» (propozycja: przycisk „Dzień bez trade'a” przy „Wejdź według rysunku”, powód + notatka, wpis NO TRADE w Notion jako wpis sesji backtestu).
import { pathToFileURL } from 'node:url';
import path from 'node:path';

export default ({ test, assert, ROOT }) => {
  const imp = (f) => import(pathToFileURL(path.join(ROOT, f)).href);
  const DAY = '2020-01-02';
  // 10:00 NY 02.01.2020 (EST, UTC−5) = 15:00 UTC
  const CUR = Date.UTC(2020, 0, 2, 15, 0) / 1000;
  const shape = (id, times) => ({ id, kind: 'trend-line', points: times.map((time, i) => ({ time, price: 9000 + i })) });
  const base = () => ({ v: 2, id: 'bt-abcdef12', name: 'everyday weekly backtest', def: { instruments: ['MNQ', 'ES'], from: DAY, balance: 50000 }, cursor: CUR, trades: [], noTrades: [], drawings: {}, book: { v: 3, positions: {}, orders: [] } });

  test('backtest-NT: id wpisu to jeden wpis na dzień i sesję, dzień z id wraca', async () => {
    const N = await imp('public/js/bt-notrade.js');
    assert.equal(N.noTradeId(DAY), 'n20200102');
    assert.ok(N.isNoTradeId('n20200102'));
    assert.ok(!N.isNoTradeId('t12') && !N.isNoTradeId('n2020') && !N.isNoTradeId(null));
    assert.equal(N.dayOfId('n20200102'), DAY);
  });

  test('backtest-NT: powody to cztery kody, etykiety przechodzą przez t(), nieznany powód odpada', async () => {
    const N = await imp('public/js/bt-notrade.js');
    assert.deepEqual(N.NT_REASONS, ['no-setup', 'be-close', 'off-hours', 'other']);
    assert.equal(N.reasonLabel('no-setup'), 'Brak setupu');
    assert.equal(N.reasonLabel('be-close'), 'BE za blisko');
    assert.equal(N.reasonLabel('off-hours'), 'Poza godzinami');
    assert.equal(N.reasonLabel('other'), 'Inny');
    assert.equal(N.reasonLabel('be-close', (s) => `EN:${s}`), 'EN:BE za blisko');
    assert.equal(N.sanitizeReason('zly'), 'other');
    assert.equal(N.sanitizeReason('no-setup'), 'no-setup');
  });

  test('backtest-NT: upsert tworzy wpis z id dnia, drugie oznaczenie tego samego dnia edytuje ten sam wpis', async () => {
    const N = await imp('public/js/bt-notrade.js');
    const s = base();
    const a = N.upsertNoTrade(s, { day: DAY, instrument: 'MNQ', reason: 'be-close', notes: 'be point too close in my opinion', at: CUR, now: 1000 });
    assert.equal(a.created, true);
    assert.equal(s.noTrades.length, 1);
    assert.deepEqual([s.noTrades[0].id, s.noTrades[0].day, s.noTrades[0].reason, s.noTrades[0].notes, s.noTrades[0].instrument], ['n20200102', DAY, 'be-close', 'be point too close in my opinion', 'MNQ']);
    assert.equal(s.noTrades[0].jEdited, 1000);
    assert.deepEqual(s.noTrades[0].notion, { id: null, state: 'pending', error: null });
    const b = N.upsertNoTrade(s, { day: DAY, instrument: 'MNQ', reason: 'no-setup', notes: 'brak setupu po rewizji', at: CUR + 60, now: 2000 });
    assert.equal(b.created, false);
    assert.equal(s.noTrades.length, 1, 'bez drugiego wpisu');
    assert.deepEqual([s.noTrades[0].reason, s.noTrades[0].notes, s.noTrades[0].jEdited, s.noTrades[0].created], ['no-setup', 'brak setupu po rewizji', 2000, 1000]);
    // stan wysyłki wpisu (należy do serwera) przeżywa edycję
    s.noTrades[0].notion = { id: 'strona-1', state: 'sent', error: null };
    N.upsertNoTrade(s, { day: DAY, instrument: 'MNQ', reason: 'other', notes: 'x', at: CUR, now: 3000 });
    assert.equal(s.noTrades[0].notion.id, 'strona-1');
    assert.equal(s.noTrades[0].jEdited, 3000);
  });

  test('backtest-NT: notatka i powód są porządkowane, długa notatka jest ucinana', async () => {
    const N = await imp('public/js/bt-notrade.js');
    const s = base();
    N.upsertNoTrade(s, { day: DAY, instrument: 'ES', reason: 'zly', notes: `  ${'a'.repeat(9000)}  `, at: CUR, now: 1 });
    assert.equal(s.noTrades[0].reason, 'other');
    assert.equal(s.noTrades[0].notes.length, N.NOTES_MAX);
    assert.throws(() => N.upsertNoTrade(s, { day: '2020-13-45', instrument: 'ES', reason: 'other', notes: '', at: CUR, now: 1 }), /day/);
    assert.throws(() => N.upsertNoTrade(s, { day: DAY, instrument: 'XX', reason: 'other', notes: '', at: CUR, now: 1 }), /instrument/);
  });

  test('backtest-NT: dzień z trade\'em nie da się oznaczyć jako bez trade\'a', async () => {
    const N = await imp('public/js/bt-notrade.js');
    const s = base();
    s.trades.push({ id: 't1', day: DAY, instrument: 'MNQ', dir: 'Long', qty: 1, entryT: CUR, exitT: CUR + 60, r: 1, pnl: 40 });
    assert.equal(N.tradesOn(s, DAY), 1);
    assert.equal(N.tradesOn(s, '2020-01-03'), 0);
    assert.throws(() => N.upsertNoTrade(s, { day: DAY, instrument: 'MNQ', reason: 'other', notes: '', at: CUR, now: 1 }), /has-trades/);
    assert.equal(s.noTrades.length, 0);
    // otwarta pozycja z tego dnia (jeszcze bez trade'a) też blokuje
    const s2 = base();
    s2.book.positions.MNQ = { instrument: 'MNQ', dir: 'Long', qty: 1, openQty: 1, entryT: CUR };
    assert.equal(N.tradesOn(s2, DAY), 1);
  });

  test('backtest-NT: R2: pozycja otwarta wcześniej i trzymana w tym dniu, a także wyjście trade\'a w tym dniu, blokują oznaczenie', async () => {
    const N = await imp('public/js/bt-notrade.js');
    const NEXT = '2020-01-03';
    // pozycja otwarta poprzedniego dnia (entryT sprzed okna dnia) i wciąż otwarta: blokuje następny dzień
    const s = base();
    s.book.positions.MNQ = { instrument: 'MNQ', dir: 'Long', qty: 1, openQty: 1, entryT: CUR };
    assert.equal(N.tradesOn(s, NEXT), 1);
    assert.throws(() => N.upsertNoTrade(s, { day: NEXT, instrument: 'MNQ', reason: 'other', notes: '', at: CUR + 86400, now: 1 }), /has-trades/);
    assert.equal(s.noTrades.length, 0);
    // pozycja po zamknięciu (openQty 0) nie blokuje
    const s0 = base();
    s0.book.positions.MNQ = { instrument: 'MNQ', dir: 'Long', qty: 1, openQty: 0, entryT: CUR };
    assert.equal(N.tradesOn(s0, NEXT), 0);
    // trade z wejściem poprzedniego dnia i wyjściem w tym dniu: decyzja sesji głównej 12.12.2026, blokuje dzień wyjścia (i dzień wejścia)
    const s2 = base();
    s2.trades.push({ id: 't1', day: DAY, instrument: 'MNQ', dir: 'Long', qty: 1, entryT: CUR, exitT: CUR + 86400, r: 1, pnl: 40 });
    assert.equal(N.tradesOn(s2, NEXT), 1);
    assert.equal(N.tradesOn(s2, DAY), 1);
    assert.equal(N.tradesOn(s2, '2020-01-06'), 0);
    assert.throws(() => N.upsertNoTrade(s2, { day: NEXT, instrument: 'MNQ', reason: 'other', notes: '', at: CUR + 86400, now: 1 }), /has-trades/);
  });

  test('backtest-NT: R12: pozycja otwarta później nie blokuje dnia sprzed jej wejścia (edycja starego wpisu), a pozycja sprzed dnia nadal go blokuje', async () => {
    const N = await imp('public/js/bt-notrade.js');
    const LATER = '2020-01-06';
    const s = base();
    s.book.positions.MNQ = { instrument: 'MNQ', dir: 'Long', qty: 1, openQty: 1, entryT: CUR + 4 * 86400 };
    assert.equal(N.tradesOn(s, DAY), 0, 'dzień sprzed wejścia nie jest zablokowany');
    assert.equal(N.tradesOn(s, '2020-01-03'), 0);
    assert.equal(N.tradesOn(s, LATER), 1, 'dzień wejścia blokuje');
    assert.equal(N.tradesOn(s, '2020-01-07'), 1, 'dzień po wejściu (pozycja wciąż otwarta) blokuje');
    N.upsertNoTrade(s, { day: DAY, instrument: 'MNQ', reason: 'other', notes: '', at: CUR, now: 1 });
    const edit = N.upsertNoTrade(s, { day: DAY, instrument: 'MNQ', reason: 'no-setup', notes: 'poprawka', at: CUR, now: 2 });
    assert.equal(edit.created, false, 'edycja wpisu z dawnego dnia przy otwartej pozycji z późniejszego dnia przechodzi');
    assert.throws(() => N.upsertNoTrade(s, { day: LATER, instrument: 'MNQ', reason: 'other', notes: '', at: CUR, now: 3 }), /has-trades/);
  });

  test('backtest-NT: R8: okno dnia NY w dniach zmiany czasu (2024-03-10 ma 23 h, 2024-11-03 ma 25 h), migawka rysunków trzyma się okna', async () => {
    const N = await imp('public/js/bt-notrade.js');
    const [a, b] = N.dayWindow('2024-03-10');
    assert.equal(b - a, 23 * 3600);
    assert.equal(a, Date.UTC(2024, 2, 10, 5, 0) / 1000, 'północ NY przed zmianą (EST)');
    assert.equal(b, Date.UTC(2024, 2, 11, 4, 0) / 1000, 'północ NY po zmianie (EDT)');
    const [c, d] = N.dayWindow('2024-11-03');
    assert.equal(d - c, 25 * 3600);
    assert.equal(c, Date.UTC(2024, 10, 3, 4, 0) / 1000);
    assert.equal(d, Date.UTC(2024, 10, 4, 5, 0) / 1000);
    // rysunek tuż po północy NY wchodzi do dnia, rysunek o 1 s przed północą NY poprzedniego dnia nie
    const doc = { v: 1, at: 'x', d: [shape('w', [a + 1, a + 60]), shape('przed', [a - 60, a - 1]), shape('po', [b, b + 60])] };
    assert.deepEqual(N.dayDrawings(doc, '2024-03-10').d.map((x) => x.id), ['w']);
    const doc2 = { v: 1, at: 'x', d: [shape('w', [c + 1, c + 60]), shape('koniec', [d - 60, d - 1]), shape('po', [d, d + 60])] };
    assert.deepEqual(N.dayDrawings(doc2, '2024-11-03').d.map((x) => x.id), ['w', 'koniec']);
  });

  test('backtest-NT: migawka rysunków dnia bierze tylko kształty z tego dnia NY, z opisami', async () => {
    const N = await imp('public/js/bt-notrade.js');
    const [from, to] = N.dayWindow(DAY);
    assert.equal(from, Date.UTC(2020, 0, 2, 5, 0) / 1000, 'północ NY (EST) = 05:00 UTC');
    assert.equal(to, Date.UTC(2020, 0, 3, 5, 0) / 1000);
    // czas w rysunkach paczki bywa w sekundach (jak w teście E2) albo w ms (jak w sesjach v1): obie postacie rozpoznaje
    const doc = { v: 1, at: 'x', d: [
      shape('dzis', [CUR, CUR + 600]),
      { id: 'opis', kind: 'callout', text: 'totd, HTF smt + LTF smt + eq + 30s ifvg', points: [{ time: CUR + 30, price: 9100 }] },
      shape('wczoraj', [CUR - 86400, CUR - 86000]),
      shape('jutro', [CUR + 86400]),
      shape('ms', [(CUR + 100) * 1000]),
      shape('przez-dzien', [CUR - 90000, CUR + 90000]),
      { id: 'bez-punktow', kind: 'horizontal-ray' },
    ] };
    const out = N.dayDrawings(doc, DAY);
    assert.deepEqual(out.d.map((x) => x.id).sort(), ['bez-punktow', 'dzis', 'ms', 'opis', 'przez-dzien'].sort());
    assert.equal(out.d.find((x) => x.id === 'opis').text, 'totd, HTF smt + LTF smt + eq + 30s ifvg');
    assert.equal(doc.d.length, 7, 'wejście bez zmian');
    assert.notEqual(out.d[0], doc.d[0], 'kopia, nie referencja');
    assert.equal(N.dayDrawings(null, DAY).d.length, 0);
  });

  test('backtest-NT: edycja rysunków dnia podbija dEdited tylko przy zmianie', async () => {
    const N = await imp('public/js/bt-notrade.js');
    const s = base();
    const dw = { v: 1, at: 'a', d: [shape('x', [CUR])] };
    N.upsertNoTrade(s, { day: DAY, instrument: 'MNQ', reason: 'other', notes: '', at: CUR, now: 10, drawings: dw });
    assert.equal(s.noTrades[0].dEdited, 10);
    assert.equal(s.noTrades[0].drawings.d.length, 1);
    N.upsertNoTrade(s, { day: DAY, instrument: 'MNQ', reason: 'other', notes: 'm', at: CUR, now: 20, drawings: { v: 1, at: 'b', d: [shape('x', [CUR])] } });
    assert.equal(s.noTrades[0].dEdited, 10, 'te same kształty: bez nowej wysyłki rysunków');
    N.upsertNoTrade(s, { day: DAY, instrument: 'MNQ', reason: 'other', notes: 'm', at: CUR, now: 30, drawings: { v: 1, at: 'c', d: [shape('x', [CUR]), shape('y', [CUR])] } });
    assert.equal(s.noTrades[0].dEdited, 30);
  });

  test('backtest-NT: wpis dnia bez trade\'a nie zmienia salda, equity, P&L ani statystyk sesji', async () => {
    const N = await imp('public/js/bt-notrade.js');
    const K = await imp('public/js/bt-konto.js');
    const S = await imp('public/js/bt-staty.js');
    const s = base();
    s.trades.push({ id: 't1', day: '2020-01-03', instrument: 'MNQ', dir: 'Long', qty: 1, entryT: CUR + 86400, exitT: CUR + 86460, r: 1, pnl: 40, entryPrice: 9000, exitPrice: 9020 });
    // R5 (przegląd 4e0cd7e, 12.12.2026): funkcje dostają też noTrades sesji, więc kod czytający wpisy dni zmieniłby wynik (inaczej asercja byłaby tautologią)
    const acc = () => K.account({ book: s.book, trades: s.trades, noTrades: s.noTrades, def: s.def, last: null });
    const stats = () => S.summary(S.mergeBacktest([], [{ id: s.id, name: s.name, trades: s.trades, noTrades: s.noTrades }]));
    const before = acc(), statsBefore = stats();
    N.upsertNoTrade(s, { day: DAY, instrument: 'MNQ', reason: 'no-setup', notes: 'x', at: CUR, now: 1 });
    const after = acc(), statsAfter = stats();
    assert.equal(s.noTrades.length, 1);
    assert.deepEqual(after, before);
    assert.deepEqual(statsAfter, statsBefore);
    assert.equal(s.trades.length, 1, 'tablica trade\'ów nietknięta');
    // nawet pełna sesja z polem noTrades przechodzi migrację bez zmian
    const { migrateSession } = await imp('public/js/bt-sesja.js');
    assert.deepEqual(migrateSession(s).noTrades, s.noTrades);
  });

  test('backtest-NT: usunięcie wpisu zwraca go z miejscem, a Cofnij przywraca go bez dubla', async () => {
    const N = await imp('public/js/bt-notrade.js');
    const s = base();
    for (const [i, [day, reason]] of [['2020-01-02', 'no-setup'], ['2020-01-03', 'be-close'], ['2020-01-06', 'no-setup']].entries()) N.upsertNoTrade(s, { day, instrument: 'MNQ', reason, notes: '', at: CUR + i, now: i + 1 });
    const r = N.removeNoTrade(s, 'n20200103');
    assert.equal(r.removed.id, 'n20200103');
    assert.equal(r.index, 1);
    assert.equal(s.noTrades.length, 2);
    assert.equal(N.removeNoTrade(s, 'n20200109'), null);
    N.restoreNoTrade(s, r.removed, r.index);
    assert.deepEqual(s.noTrades.map((x) => x.id), ['n20200102', 'n20200103', 'n20200106']);
    N.restoreNoTrade(s, r.removed, r.index);
    assert.equal(s.noTrades.length, 3, 'drugie przywrócenie nie dubluje');
  });

  test('backtest-NT: tekst notatki do Notion: powód z notatką, bez notatki sam powód', async () => {
    const N = await imp('public/js/bt-notrade.js');
    assert.equal(N.notionNotes({ reason: 'be-close', notes: 'be point too close in my opinion' }), 'Dzień bez trade\'a: BE za blisko.\nbe point too close in my opinion');
    assert.equal(N.notionNotes({ reason: 'no-setup', notes: '' }), 'Dzień bez trade\'a: Brak setupu.');
    assert.ok(N.notionNotes({ reason: 'other', notes: 'a'.repeat(9000) }).length <= 8000);
  });
};
