// backtest-NT: przycisk „Dzień bez trade'a” w replayu w przeglądarce (Chrome/Edge headless, CDP) na serwerze testowym ze świecami syntetycznymi.
// Strona robocza testy/backtest-NT.html: przycisk obok „Wejdź według rysunku”, okno powodu i notatki, wpis w doc.noTrades (nie w trade'ach, saldo bez zmian),
// rysunki dnia, edycja bez dubla, sekcja w Historii szuflady, odmowa dla dnia z trade'em, licznik dni bez sygnału, usuwanie z Cofnij.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export default ({ test, H, assert, ROOT }) => {
  const imp = (f) => import(pathToFileURL(path.join(ROOT, f)).href);
  let run = null;
  async function pageResult() {
    run ||= (async () => {
      const P = await imp('testy/przegladarka.mjs');
      if (!P.findBrowser()) return null;
      const { syntheticDay } = await imp('testy/bt-dane-syntetyczne.mjs');
      const dir = H.tmp();
      await syntheticDay(path.join(dir, 'chart-data'), { instrument: 'NQ', day: '2024-03-13', seed: 8 });
      await syntheticDay(path.join(dir, 'chart-data'), { instrument: 'NQ', day: '2024-03-12', seed: 3 });
      await syntheticDay(path.join(dir, 'chart-data'), { instrument: 'ES', day: '2024-03-13', seed: 5 });
      await syntheticDay(path.join(dir, 'chart-data'), { instrument: 'ES', day: '2024-03-12', seed: 4 });
      const S = await H.server(5741, { THQ_TEST_PAGES: '1', THQ_CONFIG_DIR: dir });
      try {
        const txt = await P.cdpPage(`${S.base}/__testy/backtest-NT.html`, { width: 1920, height: 1080, timeoutMs: 180_000 });
        // NT_DUMP=<plik>: zapis pełnego wyniku strony (lista sprawdzeń) do podglądu
        if (process.env.NT_DUMP) (await import('node:fs')).writeFileSync(process.env.NT_DUMP, txt);
        return JSON.parse(txt);
      } finally { S.stop(); }
    })();
    return run;
  }
  async function tagged(tag, min) {
    const res = await pageResult();
    if (!res) { const e = new Error('brak Chrome/Edge'); e.skipTest = true; throw e; }
    assert.ok(!res.fatal, res.fatal);
    const mine = res.checks.filter((c) => c.tag === tag);
    assert.ok(mine.length >= min, `${tag}: strona wykonała sprawdzenia (${mine.length})`);
    assert.deepEqual(mine.filter((c) => !c.ok).map((c) => c.msg), [], `${tag}: nieudane sprawdzenia`);
    assert.deepEqual(res.checks.filter((c) => c.tag === 'błąd strony').map((c) => c.msg), [], 'bez błędów strony');
  }

  test('backtest-NT: przycisk „Dzień bez trade\'a” w panelu zleceń obok „Wejdź według rysunku”', () => tagged('przycisk', 4));
  test('backtest-NT: okno powodu i notatki, cztery powody, rysunki dnia dołączone', () => tagged('okno', 8));
  test('backtest-NT: wpis w doc.noTrades bez wpływu na trade\'y i saldo, plik sesji, start wysyłki do Notion', () => tagged('wpis', 8));
  test('backtest-NT: ponowne oznaczenie tego samego dnia edytuje wpis, bez dubla', () => tagged('edycja', 6));
  test('backtest-NT: Historia szuflady z sekcją dni bez trade\'a, Zmień otwiera okno', () => tagged('szuflada', 6));
  test('backtest-NT: dzień z trade\'em lub otwartą pozycją odmawia oznaczenia', () => tagged('dzien-z-trade', 5));
  test('backtest-NT: statystyki trade\'ów nie liczą dnia bez trade\'a, kafelek „Dni bez sygnału”', () => tagged('staty', 3));
  test('backtest-NT: usuwanie wpisu z Cofnij przywraca powód, notatkę i rysunki', () => tagged('usuwanie', 7));
};
