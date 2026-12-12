// Okno „Dzień bez trade'a” w powtórce Backtestu: powód (cztery opcje) i notatka. Dla dnia już oznaczonego okno jest edycją tego samego wpisu i ma „Usuń”.
// [U] 09.12.2026 «tutaj jak juz mam opisane i chce oznaczyc jako dzien bez trade», «tak, zbuduj».
// Wygląd jak okna aplikacji (.scrim, .modal, .seg, .sp-in, .btn): statusy to tekst, bez podkładek pod statycznym tekstem. Zwraca Promise z { action: 'save', reason, notes },
// { action: 'delete' } albo null (Anuluj, Esc, klik w tło).
// English: modal for marking a replay day as "no trade": reason (4 options) + note; editing an existing entry offers delete.
import { t } from './i18n.js';
import { esc } from './format.js';
import { overlay, trapTab, nb } from './modal.js';
import { NT_REASONS, NOTES_MAX, reasonLabel, sanitizeReason } from './bt-notrade.js';

export function openNoTradeDialog({ day, dayLabel = day, entry = null, instrument = '', drawings = 0, other = 0 }) {
  return new Promise((resolve) => {
    const prev = overlay.current;
    const opener = document.activeElement;
    let reason = sanitizeReason(entry?.reason ?? 'no-setup');
    const wrap = document.createElement('div');
    wrap.className = 'scrim';
    const reasons = NT_REASONS.map((r) => `<button type="button" data-ntr="${r}" aria-pressed="${r === reason}">${esc(reasonLabel(r, t))}</button>`).join('');
    // ile rysunków dnia pójdzie do Notion i z którego wykresu (jedno pole „Rysunki” strony = jeden instrument)
    const drawNote = drawings
      ? t.p('Do wpisu dołączę {n} rysunków z tego dnia ({inst}).', drawings, { inst: instrument })
      : t('W tym dniu nie ma rysunków na wykresie {inst}, wpis pójdzie bez nich.', { inst: instrument });
    wrap.innerHTML = `<div class="modal sm bt-ntw" role="dialog" aria-modal="true" aria-labelledby="bt-nt-t" aria-describedby="bt-nt-d">
      <div class="mh"><h2 id="bt-nt-t">${esc(nb(t('Dzień bez trade\'a')))}</h2></div>
      <div class="mb">
        <p id="bt-nt-d" class="muted">${esc(nb(t('Dzień {day}: w tej powtórce nie było wejścia. Wpis trafi do Notion jako sesja backtestu (Kierunek NO TRADE), nie wpłynie na saldo ani statystyki trade\'ów.', { day: dayLabel })))}</p>
        <div class="bt-nt-f"><span class="lbl" id="bt-nt-rl">${esc(t('Powód'))}</span><div class="seg sm" role="group" aria-labelledby="bt-nt-rl">${reasons}</div></div>
        <label class="bt-nt-f"><span class="lbl">${esc(t('Notatka'))}</span><textarea class="sp-in" name="notes" rows="4" maxlength="${NOTES_MAX}" autocomplete="off" placeholder="${esc(t('np. BE za blisko, brak setupu na 30s'))}"></textarea></label>
        <p class="note bt-nt-info">${esc(drawNote)}</p>
        ${other ? `<p class="note bt-nt-info">${esc(t.p('Na wykresie drugiego instrumentu jest jeszcze {n} rysunków z tego dnia. Strona w Notion przyjmuje rysunki jednego wykresu, więc opisz je w notatce.', other))}</p>` : ''}
        <p class="note bt-nt-err" role="alert" hidden></p>
      </div>
      <div class="mf">${entry ? `<button type="button" class="btn ghost bt-nt-del" data-nt="delete">${esc(t('Usuń wpis'))}</button>` : ''}<span class="grow"></span><button type="button" class="btn ghost" data-nt="no">${esc(t('Anuluj'))}</button><button type="button" class="btn primary" data-nt="yes">${esc(entry ? t('Zapisz zmiany') : t('Oznacz dzień'))}</button></div>
    </div>`;
    document.body.appendChild(wrap);
    document.documentElement.classList.add('lb-lock');
    const dlg = wrap.firstElementChild, ta = dlg.querySelector('textarea');
    ta.value = entry?.notes || '';
    const done = (v) => {
      wrap.remove();
      overlay.current = prev;
      if (!prev) document.documentElement.classList.remove('lb-lock');
      if (opener && document.contains(opener)) opener.focus();
      resolve(v);
    };
    const save = () => done({ action: 'save', reason, notes: ta.value.trim() });
    overlay.current = {
      onKey(ev) {
        if (ev.key === 'Escape') { ev.preventDefault(); done(null); return; }
        // Ctrl+Enter zapisuje także z pola notatki; same Enter w polu dopisuje wiersz
        if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); save(); return; }
        trapTab(ev, dlg);
      },
    };
    wrap.addEventListener('click', (e) => {
      const r = e.target.closest('[data-ntr]');
      if (r) { reason = r.dataset.ntr; dlg.querySelectorAll('[data-ntr]').forEach((b) => b.setAttribute('aria-pressed', String(b === r))); return; }
      const b = e.target.closest('[data-nt]');
      if (b) { if (b.dataset.nt === 'yes') save(); else if (b.dataset.nt === 'delete') done({ action: 'delete' }); else done(null); } else if (e.target === wrap) done(null);
    });
    ta.focus();
  });
}
