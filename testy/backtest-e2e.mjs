// Odbiór modułu Backtest (pakiet H1, 1.5.0) na KOPII prawdziwych świec: pomiary §9 i scenariusz pełny §16 w Chrome/Edge headless (CDP, czas rzeczywisty).
// Uruchamiany OSOBNO od testy/run.mjs (wymaga kopii świec, której nie ma w repo):
//   1) node narzedzia/kopia-swiec-odbior.mjs --od=2019-09-01      → R:/PROJEKTY/trading-hq-wt/backtest-dane/chart-data (tylko odczyt produkcji)
//   2) node testy/backtest-e2e.mjs [> backtest-wyniki/H1-e2e.txt]
// Skrypt sam uruchamia atrapę Notion (4399) i dashboard testowy (4331) z THQ_CONFIG_DIR = TEST_CONFIG_DIR (domyślnie backtest-dane), po migracjach Notion do 006
// na atrapie, i zatrzymuje je na końcu (wyłącznie własne procesy potomne). Port 4321 (prawdziwy dashboard) i prawdziwe Notion są zakazane; bez klucza Databento.
// Przed przebiegiem kasuje w katalogu testowym tylko chart-data/backtest (sesje i indeks dni) i konfigurację atrapy: pierwsze zbudowanie indeksu jest mierzone od zera.
// Zrzuty robocze: WYNIKI (domyślnie R:/PROJEKTY/trading-hq-wt/backtest-wyniki), nigdy w repo ani w wydaniu (dane CME tylko do użytku własnego).
// Wynik: linie ✓/✗, liczby pomiarów i podsumowanie „N passed, M failed”; kod wyjścia 1 przy porażce. JSON ze szczegółami: WYNIKI/H1-e2e.json.
import { existsSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import * as H from './pomocnicze.mjs';
import { cdpPage, findBrowser } from './przegladarka.mjs';
import { checkTestDir } from '../narzedzia/katalog-testowy.mjs';

const ROOT = H.ROOT;
const DATA = path.resolve(process.env.TEST_CONFIG_DIR || 'R:/PROJEKTY/trading-hq-wt/backtest-dane');
const WYNIKI = path.resolve(process.env.WYNIKI || 'R:/PROJEKTY/trading-hq-wt/backtest-wyniki');
const PORT = Number(process.env.TEST_PORT || 4331), MOCK = Number(process.env.ATRAPA_PORT || 4399);
const ONLY = (process.env.ONLY || 'indeks,wydajnosc,scenariusz,L,171,172,173,174,175,176').split(',');
const die = (m) => { console.error(m); process.exit(2); };
const inside = (p, d) => path.resolve(p).toLowerCase().startsWith(path.resolve(d).toLowerCase() + path.sep) || path.resolve(p).toLowerCase() === path.resolve(d).toLowerCase();
if (PORT === 4321 || MOCK === 4321) die('Port 4321 to prawdziwy dashboard: odbiór działa tylko na instancji testowej.');
if (inside(DATA, ROOT)) die(`TEST_CONFIG_DIR ${DATA} leży w worktree: świece nie mogą trafić do repo.`);
// H2 (S7, P1): katalog danych tylko z allowlisty (backtest-dane albo katalog tymczasowy), sprawdzany po realpath; produkcja zawsze odrzucona (zanim cokolwiek zostanie skasowane)
try { checkTestDir(DATA, { what: 'TEST_CONFIG_DIR' }); } catch (e) { die(e.message); }
if (!existsSync(path.join(DATA, 'chart-data', 'candles', 'NQ', 'coverage.json'))) die(`Brak kopii świec w ${DATA}: uruchom najpierw narzedzia/kopia-swiec-odbior.mjs.`);
const envF = path.join(DATA, '.env');
if (existsSync(envF) && /^\s*DATABENTO_API_KEY\s*=\s*\S/m.test(readFileSync(envF, 'utf8'))) die('TEST_CONFIG_DIR/.env ma klucz Databento: instancja testowa musi działać bez niego.');
if (!findBrowser()) die('Brak Chrome/Edge.');
mkdirSync(WYNIKI, { recursive: true });

const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok: !!ok, info }); console.log(`${ok ? '✓' : '✗'} ${name}${info ? ' | ' + info : ''}`); };
const report = { started: new Date().toISOString(), data: DATA };

// ---- przygotowanie katalogu testowego: świeży stan backtestu i konfiguracja atrapy (schemat v2 → migracje do 006) ----
const btDir = path.join(DATA, 'chart-data', 'backtest');
if (inside(btDir, DATA) && existsSync(btDir)) rmSync(btDir, { recursive: true, force: true });
for (const f of ['config.local.json', '.env']) rmSync(path.join(DATA, f), { force: true });
writeFileSync(path.join(DATA, 'config.local.json'), JSON.stringify({ schemaVersion: 2, lang: 'pl' }));
const ENV = { NOTION_TOKEN: 'test-token-atrapa', NOTION_VERSION: '2026-03-11', ...H.IDS, NOTION_ROOT_URL: H.PARENT_URL, THQ_CONFIG_DIR: DATA };

let A = null, S = null;
const pids = [];
try {
  A = await H.atrapa(MOCK);
  pids.push(A.p.pid);
  const mig = await H.run(path.join(ROOT, 'update.mjs'), ['--migrate-only', '--json'], H.cleanEnv({ ...ENV, NOTION_API_BASE: A.base }));
  check('migracje Notion do 006 na atrapie', mig.code === 0, mig.code === 0 ? '' : String(mig.err || mig.out).slice(0, 300));
  S = await H.server(PORT, { ...ENV, NOTION_API_BASE: A.base, THQ_TEST_PAGES: '1' });
  pids.push(S.p.pid);
  console.log(`instancja testowa: dashboard ${S.base} (PID ${S.p.pid}), atrapa ${A.base} (PID ${A.p.pid}), dane ${DATA}`);
  const cfgTxt = existsSync(envF) ? readFileSync(envF, 'utf8') : '';
  check('instancja bez klucza Databento', !/DATABENTO_API_KEY\s*=\s*\S/.test(cfgTxt) && !process.env.DATABENTO_API_KEY, 'TEST_CONFIG_DIR/.env i środowisko bez klucza');

  // ---- indeks dni na prawdziwych danych: pierwsze zbudowanie (bez progu) i drugie ≤ 300 ms; blokada pętli serwera mierzona pingiem w trakcie ----
  if (ONLY.includes('indeks')) {
    const q = `${S.base}/api/backtest/days?instruments=NQ&from=2020-01-02&to=2024-12-31`;
    const pings = [];
    let building = true;
    const pinger = (async () => { while (building) { const t0 = performance.now(); await fetch(`${S.base}/api/ping`); pings.push(performance.now() - t0); await H.sleep(20); } })();
    let t0 = performance.now();
    const r1 = await (await fetch(q)).json();
    const first = performance.now() - t0;
    building = false; await pinger;
    t0 = performance.now();
    const r2 = await (await fetch(q)).json();
    const second = performance.now() - t0;
    t0 = performance.now();
    await (await fetch(q)).json();
    const third = performance.now() - t0;
    const n1s = r1.days.filter((d) => d.has1s?.NQ).length;
    report.index = { first: Math.round(first), second: Math.round(second), third: Math.round(third), days: r1.days.length, has1s: n1s, pingMax: Math.round(Math.max(0, ...pings)), pings: pings.length };
    check('backtest-H1: indeks na prawdziwych danych', r1.days.length > 1000 && second <= 300 && third <= 300,
      `pierwsze zbudowanie ${first.toFixed(0)} ms (bez progu), drugie ${second.toFixed(0)} ms, trzecie ${third.toFixed(0)} ms (próg 300); dni ${r1.days.length}, z 1s NQ ${n1s}; najdłuższy ping w trakcie budowy ${report.index.pingMax} ms`);
    check('backtest-H1: indeks zgodny z trasą dnia (tydzień rolla)', r2.days.find((d) => d.day === '2024-03-12')?.has1s?.NQ === true, '2024-03-12 (CPI, tydzień rolla) ma 1s w indeksie');
    const closed = ['2024-01-01', '2024-03-29', '2024-12-25'];
    check('backtest-H1: dni bez handlu poza pulą', closed.every((d) => r2.days.find((x) => x.day === d)?.has1s?.NQ === false), `${closed.join(', ')}: has1s = false (pokrycie bez świec); dni bez 1s w 2020–2024: ${r2.days.filter((d) => !d.has1s?.NQ).map((d) => d.day).join(' ')}`);
  }

  const page = async (name, { timeoutMs = 300_000, width = 1920, height = 1080, shot = null } = {}) => {
    const txt = await cdpPage(`${S.base}/__testy/${name}`, { width, height, timeoutMs, shot });
    const res = JSON.parse(txt);
    if (res.fatal) check(`${name}: strona bez błędu krytycznego`, false, res.fatal.slice(0, 400));
    for (const c of res.checks.filter((x) => x.tag === 'błąd strony')) check(`${name}: błąd strony`, false, c.msg.slice(0, 300));
    return res;
  };
  const tagged = (res, tag, name) => {
    const mine = res.checks.filter((c) => c.tag === tag);
    const bad = mine.filter((c) => !c.ok);
    check(name, mine.length > 0 && !bad.length, (bad.length ? 'NIEUDANE: ' + bad.map((c) => c.msg).join(' || ') + ' || ' : '') + mine.filter((c) => c.ok).map((c) => c.msg).join(' | '));
  };

  if (ONLY.includes('wydajnosc')) {
    const res = await page('backtest-wydajnosc.html', { timeoutMs: 600_000, shot: path.join(WYNIKI, 'H1-wydajnosc.png') });
    report.perf = res.perf;
    tagged(res, 'krok', 'backtest-H1: krok ≤ 16 ms p95');
    tagged(res, 'odtwarzanie', 'backtest-H1: odtwarzanie 100× przez 90 min');
    tagged(res, 'podpisy', 'backtest-J: odtwarzanie 100× na 1s z trzema pozycjami „Zawsze pokazuj”');
    tagged(res, 'skok', 'backtest-H1: skok do następnego dnia ≤ 1,5 s');
    tagged(res, 'weekend', 'backtest-K: odtwarzanie przez granicę dni i weekend (300×), klatki ≤ 100 ms');
    tagged(res, 'historia', 'backtest-K: pełna historia do początku danych, doładowanie nie blokuje UI');
    tagged(res, 'konto', 'backtest-L: odtwarzanie 100× na 1s z otwartą pozycją, etykietą P&L i szufladą');
    tagged(res, 'siatka', 'backtest-S: siatka przyszłości (newsy włączone): krok 1s, 5s i cztery wykresy, reset przy zmianie interwału, przewinięcie do newsa na 1s');
  }

  // L (31.10.2026): handel i journaling jak w FX Replay na prawdziwych świecach (ta sama strona co testy/backtest-L-strona.mjs na danych syntetycznych)
  if (ONLY.includes('L')) {
    // prawdziwy CPI: start 10:30 NY (po fali danych), SL 40 pkt i ryzyko 5%, żeby pozycja dożyła sprawdzeń (o 9:31 rynek schodzi 80 pkt w 5 min)
    const res = await page('backtest-L.html?sl=40&risk=5&at=10:30', { shot: path.join(WYNIKI, 'L-e2e.png') });
    for (const [tag, name] of [
      ['podglad', 'backtest-L: podgląd zlecenia (ryzyko $ i %, cel, R:R)'], ['pl', 'backtest-L: otwarty P&L na linii pozycji, equity = saldo + otwarty'],
      ['szuflada', 'backtest-L: szuflada pozycji na żywo'], ['procent', 'backtest-L: zamknięcie 50% z linii, prowizja'], ['szybki', 'backtest-L: szybki panel odchudzony'],
      ['ryzyko', 'backtest-L: ryzyko % od bieżącego salda'], ['jednostki', 'backtest-L: SL/TP w punktach, tickach, cenie'], ['zlecenie', 'backtest-L: przeciąganie zlecenia oczekującego'],
      ['journal', 'backtest-L: Journal, świece po wyjściu do znaku wodnego, rysunki tylko w migawce'],
    ]) tagged(res, tag, name);
  }

  // 1.7-1 (pozycja na wykresie): przebieg na prawdziwych świecach NQ 1s od 10:30 NY (CPI): wejście bez SL → +SL → przeciągnięcie → 50% „od pierwotnej” → BE → zamknięcie, trade w atrapie Notion
  // z `SL` = pierwszy SL; potem odtwarzanie 100× z pozycją, liniami, plakietkami i szufladą (klatki ≤ 34 ms)
  if (ONLY.includes('171')) {
    const res = await page('backtest-171-e2e.html', { timeoutMs: 600_000, shot: path.join(WYNIKI, '1.7.0-p1-e2e.png') });
    report.p171 = res.info || {};
    tagged(res, 'przebieg', 'backtest-171: przebieg na prawdziwych świecach (wejście bez SL, +SL, przeciągnięcie, 50% od pierwotnej, BE, zamknięcie)');
    tagged(res, 'klatki', 'backtest-171: odtwarzanie 100× z pozycją, liniami, plakietkami i szufladą (klatki ≤ 34 ms)');
    const pages = await A.get('/__test/pages?ds=trades');
    const txt = (p) => (p?.rich_text || p?.title || []).map((x) => x.plain_text ?? x.text?.content ?? '').join('');
    const mine = pages.filter((p) => Object.values(p.p).some((v) => v?.type === 'rich_text' && txt(v).includes(`[${res.info?.sessionId}/`)));
    const pr = mine[0]?.p || {};
    const tr = (res.info?.trades || [])[0] || {};
    check('backtest-171: atrapa Notion: strona trade\'a z SL = pierwszy SL, R i P&L jak w sesji',
      mine.length === 1 && pr.SL?.number === res.info?.firstSl && pr.R?.number === tr.r && pr['P&L $']?.number === tr.pnl,
      `stron ${mine.length}, SL ${pr.SL?.number} (pierwszy ${res.info?.firstSl}), R ${pr.R?.number}/${tr.r}, P&L ${pr['P&L $']?.number}/${tr.pnl}, BE ${pr.BE?.number ?? 'brak'}`);
  }

  // 1.7-2 (dokładanie i odwracanie): wejście 2 → dokładka 2 limit → wyjście częściowe 2 → dokładka 1 market → BE → zamknięcie na prawdziwych świecach NQ 1s od 10:30 NY; atrapa Notion dostaje JEDNĄ stronę
  // trade'a ze średnimi cenami wejścia i wyjścia, P&L i R zgodnymi z sesją; odwrócenie (dwa trade'y, zamknięty od razu do Notion); odtwarzanie 100× z pozycją z trzema dokładkami (≤ 1% klatek > 34 ms, żadna > 100 ms)
  if (ONLY.includes('172')) {
    const res = await page('backtest-172-e2e.html', { timeoutMs: 600_000, shot: path.join(WYNIKI, '1.7.0-p2-e2e.png') });
    report.p172 = res.info || {};
    tagged(res, 'przebieg', 'backtest-172: przebieg na prawdziwych świecach (wejście, dokładka limit, wyjście częściowe, dokładka market, BE, zamknięcie, niezmiennik wyniku)');
    tagged(res, 'odwrocenie', 'backtest-172: odwrócenie to dwa trade\'y, zamknięty od razu do Notion');
    tagged(res, 'klatki', 'backtest-172: odtwarzanie 100× z pozycją z trzema dokładkami, markerami i rozwiniętą szufladą (≤ 1% klatek > 34 ms, żadna > 100 ms)');
    const pages = await A.get('/__test/pages?ds=trades');
    const txt = (p) => (p?.rich_text || p?.title || []).map((x) => x.plain_text ?? x.text?.content ?? '').join('');
    const mine = pages.filter((p) => Object.values(p.p).some((v) => v?.type === 'rich_text' && txt(v).includes(`[${res.info?.sessionId}/`)));
    const idOf = (p) => Object.values(p).map((v) => (v?.type === 'rich_text' ? txt(v) : '')).join(' ').match(/\[bt-[a-z0-9]+\/(t\d+)\]/)?.[1];
    const byId = Object.fromEntries(mine.map((p) => [idOf(p.p), p.p]));
    const want = res.info?.trades || [];
    const bad = [];
    for (const tr of want) {
      const pr = byId[tr.id];
      if (!pr) { bad.push(`${tr.id}: brak strony`); continue; }
      if (pr['Cena wejścia']?.number !== tr.entryPrice || pr['Cena wyjścia']?.number !== tr.exitPrice || pr['P&L $']?.number !== tr.pnl || (tr.r != null && pr.R?.number !== tr.r)) {
        bad.push(`${tr.id}: wejście ${pr['Cena wejścia']?.number}/${tr.entryPrice}, wyjście ${pr['Cena wyjścia']?.number}/${tr.exitPrice}, P&L ${pr['P&L $']?.number}/${tr.pnl}, R ${pr.R?.number}/${tr.r}`);
      }
    }
    check('backtest-172: atrapa Notion: po jednej stronie na pozycję, średnie ceny wejścia i wyjścia, P&L i R jak w sesji',
      want.length === 3 && mine.length === 3 && bad.length === 0 && new Set(Object.keys(byId)).size === 3,
      `${bad.length ? 'NIEZGODNE: ' + bad.join('; ') + ' | ' : ''}stron ${mine.length} z ${want.length} oczekiwanych (${want.map((x) => x.id).join(', ')})`);
  }

  // 1.7-3 (auto BE i presety): preset „Runner” (SL 15 pkt, TP 3R, auto BE 1R) na prawdziwych świecach NQ 1s: wejście jednym kliknięciem, wyzwolenie progu, wyjście po BE (be = true, r = 0, pnl = 0),
  // pole „BE” strony w atrapie Notion = cena progu; potem odtwarzanie 100× z uzbrojonym progiem (≤ 1% klatek > 34 ms, żadna > 100 ms)
  if (ONLY.includes('173')) {
    const res = await page('backtest-173-e2e.html', { timeoutMs: 600_000, shot: path.join(WYNIKI, '1.7.0-p3-e2e.png') });
    report.p173 = res.info || {};
    tagged(res, 'przebieg', 'backtest-173: preset Runner na prawdziwych świecach (wejście jednym kliknięciem, wyzwolenie auto BE, wyjście po BE: be = true, r = 0)');
    tagged(res, 'klatki', 'backtest-173: odtwarzanie 100× z uzbrojonym auto BE, znacznikiem progu i kolumną szuflady (≤ 1% klatek > 34 ms, żadna > 100 ms)');
    const pages = await A.get('/__test/pages?ds=trades');
    const txt = (p) => (p?.rich_text || p?.title || []).map((x) => x.plain_text ?? x.text?.content ?? '').join('');
    const mine = pages.filter((p) => Object.values(p.p).some((v) => v?.type === 'rich_text' && txt(v).includes(`[${res.info?.sessionId}/`)));
    const pr = mine[0]?.p || {};
    const tr = (res.info?.trades || [])[0] || {};
    check('backtest-173: atrapa Notion: strona trade\'a z polem BE = cena progu auto BE (nie cena wejścia), R i P&L jak w sesji',
      mine.length === 1 && Number.isFinite(tr.beAt) && pr.BE?.number === tr.beAt && pr.BE?.number !== tr.entryPrice && pr.R?.number === tr.r && pr['P&L $']?.number === tr.pnl,
      `stron ${mine.length}, BE ${pr.BE?.number} (próg ${tr.beAt}, wejście ${tr.entryPrice}), R ${pr.R?.number}/${tr.r}, P&L ${pr['P&L $']?.number}/${tr.pnl}`);
  }

  // 1.7-4 (prawy klik i nawigacja): krok 15s na wykresie 5m (p95 ≤ 16 ms), prawy klik → Sprzedaj limit po cenie kliknięcia z presetu (wypełnienie po tej cenie), skok do ceny i do daty
  // ~4 dni handlowych w przód z otwartą pozycją (≤ 1,5 s do wyniku), trasa find-price porównana z przeliczeniem na surowych świecach
  if (ONLY.includes('174')) {
    const res = await page('backtest-174-e2e.html', { timeoutMs: 600_000, shot: path.join(WYNIKI, '1.7.0-p4-e2e.png') });
    report.p174 = res.info || {};
    tagged(res, 'krok', 'backtest-174: krok 15s na wykresie 5m, p95 czesci synchronicznej kroku ≤ 16 ms');
    tagged(res, 'menu', 'backtest-174: prawy klik na prawdziwych świecach → limit po cenie kliknięcia z presetu, wypełnienie po tej cenie');
    tagged(res, 'cena', 'backtest-174: skok do ceny 5 dni w przód z otwartą pozycją (≤ 1,5 s, kursor na końcu świecy z dotknięciem)');
    tagged(res, 'data', 'backtest-174: skok do daty ~4 dni w przód z otwartą pozycją (≤ 1,5 s)');
    tagged(res, 'cena20', 'backtest-174: skok do ceny z limitem 20 dni i otwartą pozycją (≤ 5 s), najgorszy przypadek w przeglądarce ≤ 8,5 s');
    tagged(res, 'notion', 'backtest-174: trade zamknięty po drodze w skoku trafia do atrapy Notion, komunikat Po drodze zostaje');
  }

  // 1.7-5 (kilka TP z procentem wielkości): preset „Drabina” (SL 15 pkt, TP 1R 50% / 2R 30% / 6R reszta, auto BE 2R) na prawdziwych świecach NQ 1s: wejście jednym kliknięciem, trafienie TP1 i TP2,
  // auto BE, wyjście reszty po BE; atrapa Notion: jedna strona na trade ze średnią ceną wyjścia, łącznym wynikiem i polem TP = ostatni cel drabiny; potem odtwarzanie 100× z czterema poziomami
  // (≤ 1% klatek > 34 ms, żadna > 100 ms)
  if (ONLY.includes('175')) {
    const res = await page('backtest-175-e2e.html', { timeoutMs: 600_000, shot: path.join(WYNIKI, '1.7.0-p5-e2e.png') });
    report.p175 = res.info || {};
    tagged(res, 'przebieg', 'backtest-175: preset Drabina na prawdziwych świecach (wejście jednym kliknięciem, TP1 i TP2, auto BE, wyjście po BE, wynik łączny)');
    tagged(res, 'klatki', 'backtest-175: odtwarzanie 100× z czterema poziomami TP, progiem auto BE i szufladą (≤ 1% klatek > 34 ms, żadna > 100 ms)');
    const pages = await A.get('/__test/pages?ds=trades');
    const txt = (p) => (p?.rich_text || p?.title || []).map((x) => x.plain_text ?? x.text?.content ?? '').join('');
    const mine = pages.filter((p) => Object.values(p.p).some((v) => v?.type === 'rich_text' && txt(v).includes(`[${res.info?.sessionId}/`)));
    const pr = mine[0]?.p || {};
    const tr = (res.info?.trades || [])[0] || {};
    check('backtest-175: atrapa Notion: jedna strona trade\'a z drabiną: cena wyjścia = średnia ważona wyjść, P&L łączny, pole TP = ostatni cel, R jak w sesji',
      mine.length === 1 && Number.isFinite(tr.exitPrice) && pr['Cena wyjścia']?.number === tr.exitPrice && pr['P&L $']?.number === tr.pnl && pr.TP?.number === tr.tp && pr.R?.number === tr.r && pr['Cena wejścia']?.number === tr.entryPrice,
      `stron ${mine.length}, wyjście ${pr['Cena wyjścia']?.number}/${tr.exitPrice}, P&L ${pr['P&L $']?.number}/${tr.pnl}, TP ${pr.TP?.number}/${tr.tp}, R ${pr.R?.number}/${tr.r}`);
  }

  // 1.8.2 (Dzień bez trade'a): przycisk w replayu na prawdziwych świecach NQ, prawdziwa wysyłka do atrapy Notion: strona z Typ Backtest, Kierunek NO TRADE, znacznikiem [sesja/n20240312],
  // powodem w Notatkach i rysunkami dnia; drugie oznaczenie zmienia tę samą stronę (bez dubla); dzień z trade'em odmawia, a trade trafia do Notion obok
  if (ONLY.includes('176')) {
    const res = await page('backtest-176-e2e.html', { timeoutMs: 300_000, shot: path.join(WYNIKI, 'dzien-bez-trade-e2e.png') });
    report.p176 = res.info || {};
    tagged(res, 'oznaczenie', "backtest-176: Dzień bez trade'a na prawdziwych świecach: wpis w sesji, zero trade'ów, saldo bez zmian, wysyłka do Notion");
    tagged(res, 'edycja', "backtest-176: drugie oznaczenie tego samego dnia zmienia powód w tej samej stronie Notion");
    tagged(res, 'trade', "backtest-176: dzień z trade'em odmawia, trade idzie do Notion obok wpisu dnia bez trade'a");
    const pages = await A.get('/__test/pages?ds=trades');
    const txt = (p) => (p?.rich_text || p?.title || []).map((x) => x.plain_text ?? x.text?.content ?? '').join('');
    const mine = pages.filter((p) => Object.values(p.p).some((v) => v?.type === 'rich_text' && txt(v).includes(`[${res.info?.sessionId}/`)));
    const nt = mine.find((p) => txt(p.p['Sesja backtestu']).includes('/n20240312]'));
    const pr = nt?.p || {};
    let draw = null;
    try { draw = JSON.parse(txt(pr.Rysunki)); } catch { draw = null; }
    check("backtest-176: atrapa Notion: jedna strona dnia bez trade'a (Typ Backtest, Kierunek NO TRADE, data dnia, powód i notatka po edycji, rysunek z opisem, bez pól wyniku)",
      mine.length === 2 && !!nt && pr.Typ?.select?.name === 'Backtest' && pr.Kierunek?.select?.name === 'NO TRADE' && /2024-03-12/.test(pr.Data?.date?.start || '') && /Dzień bez trade'a/.test(txt(pr['Notatki'])) && /notatka po edycji/.test(txt(pr['Notatki']))
        && (draw?.d || []).length === 1 && draw.d[0].text.startsWith('CPI, brak sygnału') && pr['P&L $']?.number == null && pr.R?.number == null && pr['Cena wejścia']?.number == null,
      `stron sesji ${mine.length} (oczekiwane 2: dzień + trade), Typ ${pr.Typ?.select?.name}, Kierunek ${pr.Kierunek?.select?.name}, Data ${pr.Data?.date?.start}, Notatki „${txt(pr['Notatki']).slice(0, 90)}”, rysunków ${(draw?.d || []).length}, P&L ${pr['P&L $']?.number}, R ${pr.R?.number}`);
  }

  if (ONLY.includes('scenariusz')) {
    const res = await page('backtest-odbior.html', { timeoutMs: 600_000, shot: path.join(WYNIKI, 'H1-scenariusz.png') });
    report.scenario = res.info || {};
    for (const [tag, name] of [
      ['kreator', 'backtest-H1: sesja CPI 2024'], ['dni', 'backtest-K: trzy dni skokiem „Następny dzień z filtra”'], ['trade', "backtest-H1: trade'y"], ['rysunki', 'backtest-H1: rysunki z calloutem'],
      ['journal', 'backtest-H1: journaling'], ['notion', 'backtest-K: trade od razu → atrapa Notion'], ['staty', 'backtest-H1: statystyki'],
      ['tf', 'backtest-H1: TF sekundowe współgrają'], ['przyszlosc', 'backtest-H1: brak przyszłości end-to-end'],
    ]) tagged(res, tag, name);
    // atrapa Notion: strony Backtest z polami, znacznik sesji, MAE/MFE, rysunki; bez dubli po drugim „Zapisz do Notion”
    const pages = await A.get('/__test/pages?ds=trades');
    const sid = res.info?.sessionId;
    const txt = (p) => (p?.rich_text || p?.title || []).map((x) => x.plain_text ?? x.text?.content ?? '').join('');
    const bt = pages.filter((p) => Object.values(p.p).some((v) => v?.type === 'rich_text' && txt(v).includes(`[${sid}/`)));
    const markers = bt.map((p) => Object.values(p.p).map((v) => (v?.type === 'rich_text' ? txt(v) : '')).join(' ').match(/\[bt-[a-z0-9]+\/t\d+\]/)?.[0]).filter(Boolean);
    const want = res.info?.sentIds || [];
    const files = await A.get('/__test/uploads').catch(() => []);
    report.notion = { pages: bt.length, markers, want, uploads: files.length, sample: bt[0]?.p ? Object.fromEntries(Object.entries(bt[0].p).map(([k, v]) => [k, v?.type === 'number' ? v.number : v?.type === 'select' ? v.select?.name : v?.type === 'date' ? v.date?.start : txt(v) || v?.type])) : null };
    check('backtest-H1: atrapa Notion ma strony trade\'ów sesji bez dubli', bt.length === want.length && new Set(markers).size === markers.length && want.every((id) => markers.some((m) => m.endsWith(`/${id}]`))),
      `stron ${bt.length}, oczekiwane ${want.length} (${want.join(', ')}), znaczniki ${markers.join(' ')}`);
    // pola stron względem trade'ów sesji (typ, R, USD, MAE/MFE, znacznik sesji) i rysunki T1 (linia i callout narysowane przed zamknięciem)
    const idOf = (p) => Object.values(p).map((v) => (v?.type === 'rich_text' ? txt(v) : '')).join(' ').match(/\[bt-[a-z0-9]+\/(t\d+)\]/)?.[1];
    const byId = Object.fromEntries(bt.map((p) => [idOf(p.p), p.p]));
    const fieldBad = [];
    for (const tr of res.info?.trades || []) {
      const p = byId[tr.id];
      if (!p) { fieldBad.push(`${tr.id}: brak strony`); continue; }
      const num = (k) => p[k]?.number;
      if (p.Typ?.select?.name !== 'Backtest') fieldBad.push(`${tr.id}: Typ ${p.Typ?.select?.name}`);
      if (num('R') !== tr.r || num('P&L $') !== tr.pnl) fieldBad.push(`${tr.id}: R ${num('R')}/${tr.r}, P&L ${num('P&L $')}/${tr.pnl}`);
      if (num('MAE (R)') !== tr.maeR || num('MFE (R)') !== tr.mfeR) fieldBad.push(`${tr.id}: MAE/MFE ${num('MAE (R)')}/${num('MFE (R)')} zamiast ${tr.maeR}/${tr.mfeR}`);
      if (!txt(p['Sesja backtestu']).startsWith('CPI 2024 [')) fieldBad.push(`${tr.id}: Sesja backtestu „${txt(p['Sesja backtestu'])}”`);
    }
    let draw = null;
    try { draw = JSON.parse(txt(byId.t1?.Rysunki)); } catch { draw = null; }
    const kinds = (draw?.d || []).map((x) => x.kind).sort().join(',');
    check('backtest-H1: pola stron w atrapie i rysunki', fieldBad.length === 0 && (res.info?.trades || []).length === 4 && kinds === 'callout,trend-line',
      `${fieldBad.length ? 'NIEZGODNE: ' + fieldBad.join('; ') + ' | ' : ''}Typ, R, P&L $, MAE (R), MFE (R), Sesja backtestu zgodne z sesją (${(res.info?.trades || []).length} trade'y); Rysunki t1: ${kinds || 'brak'}`);
  }
} catch (e) {
  check('przebieg bez wyjątku', false, String(e?.stack || e).slice(0, 600));
} finally {
  // wyłącznie własne procesy potomne (PID z tego przebiegu)
  for (const p of [S?.p, A?.p]) { try { p?.kill(); } catch { /* już nie żyje */ } }
  await H.sleep(500);
  report.pids = pids;
  report.results = results;
  writeFileSync(path.join(WYNIKI, 'H1-e2e.json'), JSON.stringify(report, null, 1));
  const failed = results.filter((r) => !r.ok).length;
  // trzy liczby (zasada „dowód, nie status”): pominięte to sekcje spoza ONLY (domyślnie wszystkie dziewięć sekcji jest uruchamianych, więc 0)
  const skippedSec = ['indeks', 'wydajnosc', 'scenariusz', 'L', '171', '172', '173', '174', '175', '176'].filter((x) => !ONLY.includes(x));
  console.log(`\n${results.length - failed} passed, ${failed} failed, ${skippedSec.length} skipped${skippedSec.length ? ` (${skippedSec.join(', ')})` : ''} (procesy ${pids.join(', ')} zatrzymane)`);
  process.exit(failed ? 1 : 0);
}
