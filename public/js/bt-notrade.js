// „Dzień bez trade'a” w powtórce Backtestu: oznaczenie, że w danym dniu powtórki nie było wejścia, z powodem i notatką.
// [U] 09.12.2026 «tutaj jak juz mam opisane i chce oznaczyc jako dzien bez trade», «tak, zbuduj». Wpis sesji (jeden na dzień NY i sesję) idzie do Notion jako Typ Backtest, Kierunek NO TRADE,
// przypięty do sesji tym samym znacznikiem „[sesja/n<RRRRMMDD>]” co trade'y, z rysunkami dnia i opisami.
// Wpis leży w osobnej tablicy `doc.noTrades`, nigdy w `doc.trades`: saldo, equity, P&L, historia pozycji, MAE/MFE, Cofnij i statystyki trade'ów czytają tylko `trades`, więc ich nie widzą.
// Czysty moduł bez DOM i bez i18n (działa w przeglądarce i w Node; serwer przekazuje swoje `t`).
// English: "day with no trade" marker of a backtest session: one entry per NY day and session in `doc.noTrades`, kept apart from `doc.trades` so no balance, equity, P&L or stats can see it.
import { nyAt } from './bt-czas.js';

export const NT_REASONS = ['no-setup', 'be-close', 'off-hours', 'other'];
export const NOTES_MAX = 2000;
// Notion przyjmuje notatkę do 8000 znaków (lib/writes.mjs, k.text('notes')); tekst z powodem mieści się z zapasem
const NOTION_NOTES_MAX = 8000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^n(\d{4})(\d{2})(\d{2})$/;
const INSTRUMENTS = ['ES', 'NQ', 'MES', 'MNQ'];
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const validDay = (d) => {
  if (typeof d !== 'string' || !DAY_RE.test(d)) return false;
  const [y, m, dd] = d.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, dd));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === dd;
};

export const noTradeId = (day) => `n${String(day).replaceAll('-', '')}`;
export const isNoTradeId = (id) => typeof id === 'string' && ID_RE.test(id) && validDay(dayOfId(id));
export function dayOfId(id) {
  const m = typeof id === 'string' ? ID_RE.exec(id) : null;
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

// Etykiety powodów: `tr` to t() przeglądarki albo serwera (bez niego tekst polski)
export function reasonLabel(code, tr = (s) => s) {
  switch (code) {
    case 'no-setup': return tr('Brak setupu');
    case 'be-close': return tr('BE za blisko');
    case 'off-hours': return tr('Poza godzinami');
    default: return tr('Inny');
  }
}
export const sanitizeReason = (r) => (NT_REASONS.includes(r) ? r : 'other');

// Dzień NY od 00:00 do 00:00 następnego dnia, w sekundach epoki UTC (czas letni i zimowy liczy nyAt)
export function dayWindow(day) {
  const [y, m, d] = day.split('-').map(Number), n = new Date(Date.UTC(y, m - 1, d + 1));
  const next = `${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, '0')}-${String(n.getUTCDate()).padStart(2, '0')}`;
  return [nyAt(day, '00:00'), nyAt(next, '00:00')];
}

// Czas punktu rysunku: paczka zapisuje sekundy epoki, sesje v1 miały milisekundy; powyżej 1e11 to milisekundy
const secOf = (v) => (typeof v === 'number' && Number.isFinite(v) ? (v > 1e11 ? v / 1000 : v) : null);
// Migawka rysunków instrumentu z tego dnia NY: kształt wchodzi, gdy któryś z jego punktów leży w dniu albo kształt obejmuje cały dzień; kształt bez punktów (np. ustawienia bez czasu)
// zostaje, bo nie da się go przypisać do innego dnia. Opisy (callout, tekst) są częścią kształtu, więc idą razem z nim.
export function dayDrawings(doc, day) {
  const [from, to] = dayWindow(day);
  const keep = [];
  for (const sh of Array.isArray(doc?.d) ? doc.d : []) {
    const ts = (Array.isArray(sh?.points) ? sh.points : []).map((p) => secOf(p?.time)).filter((x) => x != null);
    if (!ts.length) { keep.push(clone(sh)); continue; }
    const lo = Math.min(...ts), hi = Math.max(...ts);
    if ((lo >= from && lo < to) || (hi >= from && hi < to) || (lo < from && hi >= to)) keep.push(clone(sh));
  }
  return { ...(doc && typeof doc === 'object' ? clone({ v: doc.v, lib: doc.lib, at: doc.at }) : { v: 1 }), d: keep };
}

const list = (session) => (Array.isArray(session?.noTrades) ? session.noTrades.filter((x) => x && typeof x === 'object') : []);
export const noTradeOf = (session, day) => list(session).find((x) => x.day === day) || null;
// Ile trade'ów i pozycji blokuje ten dzień NY. R2 (przegląd 4e0cd7e, 12.12.2026): blokuje (1) trade zamknięty z wejściem (x.day) albo wyjściem (exitT w oknie dnia) w tym dniu,
// (2) każda pozycja otwarta w chwili oznaczenia, bez względu na dzień wejścia. Decyzja sesji głównej (gust, odwracalna): wyjście trade'a w tym dniu też blokuje oznaczenie.
export function tradesOn(session, day) {
  const [from, to] = dayWindow(day);
  const closed = (Array.isArray(session?.trades) ? session.trades : []).filter((x) => x && (x.day === day || (Number.isFinite(x.exitT) && x.exitT >= from && x.exitT < to))).length;
  // R12 (przegląd e7cb053, 12.12.2026): pozycja otwarta blokuje tylko dni, w których istniała (wejście przed końcem dnia), nie dni sprzed wejścia
  const open = Object.values(session?.book?.positions || {}).filter((p) => p && (Number.isFinite(p.openQty) ? p.openQty > 0 : Number(p.qty) > 0) && !(Number.isFinite(p.entryT) && p.entryT >= to)).length;
  return closed + open;
}

const err = (field, code) => Object.assign(new Error(`bt-notrade: ${field} (${code})`), { field, code });
// upsertNoTrade(session, { day, instrument, reason, notes, at, now, drawings? }) → { entry, created }
// Jeden wpis na dzień i sesję: drugie oznaczenie tego samego dnia zmienia ten sam wpis (stan wysyłki do Notion zostaje, serwer zaktualizuje tę samą stronę).
// jEdited = czas zmiany powodu i notatki, dEdited = czas zmiany rysunków (tylko gdy kształty się różnią), jak w trade'ach (lib/backtest-sync.mjs).
export function upsertNoTrade(session, { day, instrument, reason, notes, at, now, drawings = undefined }) {
  if (!validDay(day)) throw err('day', 'bad-day');
  if (!INSTRUMENTS.includes(instrument)) throw err('instrument', 'bad-instrument');
  if (tradesOn(session, day)) throw err('day', 'has-trades');
  const text = String(notes ?? '').trim().slice(0, NOTES_MAX);
  const id = noTradeId(day);
  const arr = (session.noTrades = Array.isArray(session.noTrades) ? session.noTrades : []);
  let entry = arr.find((x) => x && x.id === id);
  const created = !entry;
  if (created) {
    entry = { id, kind: 'no-trade', day, instrument, reason: sanitizeReason(reason), notes: text, at: Number.isFinite(at) ? at : null, created: now, jEdited: now, dEdited: 0, drawings: null, notion: { id: null, state: 'pending', error: null } };
    arr.push(entry);
    arr.sort((a, b) => String(a.day).localeCompare(String(b.day)));
  } else {
    Object.assign(entry, { instrument, reason: sanitizeReason(reason), notes: text, at: Number.isFinite(at) ? at : entry.at, jEdited: now });
  }
  if (drawings !== undefined) {
    const next = drawings && Array.isArray(drawings.d) ? clone(drawings) : null;
    const same = JSON.stringify(entry.drawings?.d ?? null) === JSON.stringify(next?.d ?? null);
    if (!same) { entry.drawings = next; entry.dEdited = now; }
  }
  return { entry, created };
}

export function removeNoTrade(session, id) {
  const arr = Array.isArray(session?.noTrades) ? session.noTrades : [];
  const index = arr.findIndex((x) => x && x.id === id);
  if (index < 0) return null;
  const [removed] = arr.splice(index, 1);
  return { removed, index };
}
// Cofnij: wpis wraca na swoje miejsce (bez dubla, gdy już jest)
export function restoreNoTrade(session, entry, index) {
  const arr = (session.noTrades = Array.isArray(session.noTrades) ? session.noTrades : []);
  if (arr.some((x) => x && x.id === entry.id)) return false;
  arr.splice(Math.max(0, Math.min(index, arr.length)), 0, entry);
  return true;
}

// Notatka strony w Notion: „Dzień bez trade'a: <powód>.” i w nowym wierszu notatka użytkownika. Powód idzie do notatki, bo pole „Powód” w bazie Trade'y ma własną, stałą listę
// (Koniec dnia, Limit trade'ów, Nie było mnie…) i dopisanie do niej opcji byłoby zmianą bazy użytkownika.
export function notionNotes(entry, tr = (s) => s) {
  const head = `${tr('Dzień bez trade\'a')}: ${reasonLabel(entry?.reason, tr)}.`;
  const body = String(entry?.notes ?? '').trim();
  return (body ? `${head}\n${body}` : head).slice(0, NOTION_NOTES_MAX);
}
