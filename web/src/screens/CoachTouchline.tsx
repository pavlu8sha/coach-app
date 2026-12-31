import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { fmtDate } from '../lib/coach';
import { inTelegram } from '../lib/telegram';
import { PLAN_MAX_BYTES, readPlan, sessionFile, type PlanProblem, type SessionSlot, type TouchlinePlan } from '../lib/touchline';
import { BackNav } from '../ui/nav';

/** Ответ сверки занятия перед передачей файла и перед показом плана: свежие данные, причина отказа или null, если экран уже не актуален. */
export type SlotCheck = { slot: SessionSlot } | { error: 'changed' | 'failed' } | null;

const READY_MS = 15_000; // сколько проверенный файл ждет второго нажатия, если «Поделиться» не открылось сразу

function canShare(file: File): boolean {
  try { return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }); } catch { return false; }
}
const sameSlot = (a: SessionSlot, b: SessionSlot) => a.name === b.name && a.day === b.day && a.time === b.time && a.total === b.total;

// План занятия из Touchline (#271): передать занятие файлом и открыть вернувшийся план. План живет только на этом экране.
export default function CoachTouchline({ initial, check, onBack }: { initial: SessionSlot; check: () => Promise<SlotCheck>; onBack: () => void }) {
  const [slot, setSlot] = useState(initial);
  const [plan, setPlan] = useState<TouchlinePlan | null>(null);
  const [problem, setProblem] = useState<PlanProblem | 'changed' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Проверенный файл на одно нажатие: iPhone открывает «Поделиться» только сразу после касания, а сверка могла занять дольше
  const [ready, setReady] = useState<{ file: File; at: number } | null>(null);
  const live = useRef(true);
  const reading = useRef(0);
  const sending = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => { setReady(null); setMsg(null); }, READY_MS);
    return () => clearTimeout(timer);
  }, [ready]);
  const telegram = inTelegram();

  /** Занятие на сервере сейчас; null, если экран уже не актуален. Сбой запроса не выдает прежние данные за свежие. */
  async function askServer(): Promise<SlotCheck> {
    try { return await check(); } catch { return { error: 'failed' }; }
  }

  async function send() {
    if (sending.current) return;
    setMsg(null);
    setReady(null);
    // В Mini App переход по ссылке на файл уводит окно со страницы приложения: файл отдаем через «Поделиться».
    if (telegram && !canShare(sessionFile(slot))) {
      setMsg({ ok: false, text: tr('В Telegram на этом устройстве файл передать нельзя. Откройте приложение в браузере.') });
      return;
    }
    const checked = ready && Date.now() - ready.at < READY_MS ? ready : null;
    sending.current = true;
    setBusy(true);
    try {
      let file = checked?.file;
      if (!file) {
        const answer = await askServer();
        if (!live.current || !answer) return;
        if ('error' in answer) {
          setMsg({ ok: false, text: answer.error === 'changed' ? tr('Занятие изменилось или больше недоступно') : tr('Не удалось загрузить этот раздел') });
          // Открытый план больше не подтвержден: убираем его, после сбоя связи просим выбрать файл еще раз (#1660)
          if (plan) { setPlan(null); setProblem(answer.error === 'failed' ? 'failed' : null); }
          return;
        }
        if (!sameSlot(answer.slot, slot)) { setSlot(answer.slot); setPlan(null); setProblem(null); }
        file = sessionFile(answer.slot);
      }
      if (telegram) {
        const at = Date.now();
        try {
          await navigator.share({ files: [file] });
          if (live.current) setMsg({ ok: true, text: tr('Файл передан в меню «Поделиться».') });
        } catch (e) {
          const reason = (e as { name?: string }).name;
          if (!live.current || reason === 'AbortError') return;
          if (reason !== 'NotAllowedError') setMsg({ ok: false, text: tr('Не удалось передать файл. Попробуйте еще раз.') });
          else if (checked) setMsg({ ok: false, text: tr('В Telegram на этом устройстве файл передать нельзя. Откройте приложение в браузере.') });
          else {
            setReady({ file, at });
            setMsg({ ok: true, text: tr('Занятие проверено. Нажмите «Поделиться проверенным файлом».') });
          }
        }
        return;
      }
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMsg({ ok: true, text: tr('Файл занятия скачан.') });
    } catch {
      if (live.current) setMsg({ ok: false, text: tr('Не удалось передать файл. Попробуйте еще раз.') });
    } finally {
      sending.current = false;
      if (live.current) setBusy(false);
    }
  }

  async function open(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    const own = ++reading.current;
    const current = () => live.current && own === reading.current;
    setPlan(null);
    setProblem(null);
    setChecking(true);
    let text = '';
    try { if (file.size <= PLAN_MAX_BYTES) text = await file.text(); } catch { /* файл не читается */ }
    input.value = ''; // тот же файл можно выбрать еще раз
    if (!current()) return;
    const first = readPlan(text, slot);
    if ('problem' in first && first.problem === 'invalid') { setChecking(false); setProblem('invalid'); return; }
    // План сравнивается с тем занятием, которое на сервере сейчас, а не с тем, что было при открытии экрана (#1653)
    const answer = await askServer();
    if (!current()) return;
    setChecking(false);
    if (!answer) return;
    if ('error' in answer) { setReady(null); setMsg(null); setProblem(answer.error); return; }
    if (!sameSlot(answer.slot, slot)) { setReady(null); setMsg(null); setSlot(answer.slot); }
    const result = readPlan(text, answer.slot);
    if ('plan' in result) setPlan(result.plan); else setProblem(result.problem);
  }

  return (
    <main className="page">
      <BackNav managed onBack={onBack} />
      <h1>{tr('План Touchline')}</h1>
      <p style={{ overflowWrap: 'anywhere' }}>{slot.name} · {fmtDate(slot.day)} · {slot.time} · {tr('Игроков: {n}', { n: slot.total })}</p>
      <div className="ks-card">
        <p>{tr('Передайте занятие в Touchline, составьте там план и откройте его здесь.')}</p>
        <p className="ks-muted">{tr('В файле только группа, дата, время и число игроков в составе. Имен детей нет.')}</p>
        <button type="button" className="ks-btn secondary" disabled={busy || checking} onClick={() => void send()}>
          {ready ? tr('Поделиться проверенным файлом') : telegram ? tr('Передать файл занятия') : tr('Скачать файл занятия')}
        </button>
        {msg && <p className={msg.ok ? 'ks-ok' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      </div>
      <div className="ks-card">
        <label className="field">{tr('Файл плана из Touchline')}
          <input type="file" accept=".json,application/json" disabled={busy} onChange={e => void open(e.currentTarget)} />
        </label>
        <p className="ks-muted">{tr('План виден, пока открыт этот экран. В журнал и на сервер он не записывается.')}</p>
        {checking && <p role="status">{tr('Загрузка…')}</p>}
        {problem && <p className="error" role="alert">{problem === 'mismatch'
          ? tr('План составлен для другого занятия: не совпадает группа, дата, время или число игроков. Выберите другой файл.')
          : problem === 'changed' ? tr('Занятие изменилось или больше недоступно')
          : problem === 'failed' ? tr('Не удалось сверить занятие. Проверьте связь и выберите файл еще раз.')
          : tr('Это не план Touchline, или файл поврежден. Выберите другой файл.')}</p>}
      </div>
      {plan && (
        <section style={{ overflowWrap: 'anywhere' }}>
          <h2>{plan.title}</h2>
          <ol>{plan.blocks.map((b, i) => (
            <li key={i}>
              <strong>{b.name} · {tr('{n} мин', { n: b.min })}</strong>
              {b.rules && <p style={{ whiteSpace: 'pre-line' }}>{b.rules}</p>}
            </li>
          ))}</ol>
        </section>
      )}
    </main>
  );
}
