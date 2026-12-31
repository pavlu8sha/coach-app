import { useEffect, useRef, useState } from 'react';
import { tr } from '../i18n';
import { fmtDate } from '../lib/coach';
import { inTelegram } from '../lib/telegram';
import { PLAN_MAX_BYTES, readPlan, sessionFile, type PlanProblem, type SessionSlot, type TouchlinePlan } from '../lib/touchline';
import { BackNav } from '../ui/nav';

/** Ответ сверки занятия перед передачей: свежие данные, причина отказа или null, если экран уже не актуален. */
export type SlotCheck = { slot: SessionSlot } | { error: 'changed' | 'failed' } | null;

const READY_MS = 60_000; // сколько действует сверка, если «Поделиться» попросило нажать еще раз

function canShare(file: File): boolean {
  try { return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }); } catch { return false; }
}
const sameSlot = (a: SessionSlot, b: SessionSlot) => a.name === b.name && a.day === b.day && a.time === b.time && a.total === b.total;

// План занятия из Touchline (#271): передать занятие файлом и открыть вернувшийся план. План живет только на этом экране.
export default function CoachTouchline({ initial, check, onBack }: { initial: SessionSlot; check: () => Promise<SlotCheck>; onBack: () => void }) {
  const [slot, setSlot] = useState(initial);
  const [plan, setPlan] = useState<TouchlinePlan | null>(null);
  const [problem, setProblem] = useState<PlanProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const live = useRef(true);
  const reading = useRef(0);
  const ready = useRef<{ file: File; at: number } | null>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const telegram = inTelegram();

  async function fresh(): Promise<File | null> {
    if (ready.current && Date.now() - ready.current.at < READY_MS) return ready.current.file;
    ready.current = null;
    const answer = await check();
    if (!live.current || !answer) return null;
    if ('error' in answer) {
      setMsg({ ok: false, text: answer.error === 'changed' ? tr('Занятие изменилось или больше недоступно') : tr('Не удалось загрузить этот раздел') });
      return null;
    }
    if (!sameSlot(answer.slot, slot)) { reading.current++; setSlot(answer.slot); setPlan(null); setProblem(null); }
    const file = sessionFile(answer.slot);
    ready.current = { file, at: Date.now() };
    return file;
  }

  async function send() {
    if (busy) return;
    setMsg(null);
    // В Mini App переход по ссылке на файл уводит окно со страницы приложения: файл отдаем через «Поделиться».
    if (telegram && !canShare(sessionFile(slot))) {
      setMsg({ ok: false, text: tr('В Telegram на этом устройстве файл передать нельзя. Откройте приложение в браузере.') });
      return;
    }
    setBusy(true);
    try {
      const file = await fresh();
      if (!file) return;
      if (telegram) {
        try {
          await navigator.share({ files: [file] });
          ready.current = null;
          if (live.current) setMsg({ ok: true, text: tr('Файл передан в меню «Поделиться».') });
        } catch (e) {
          if (live.current && (e as { name?: string }).name !== 'AbortError') setMsg({ ok: false, text: tr('Файл готов. Нажмите «Передать файл занятия» еще раз.') });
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
      ready.current = null;
      setMsg({ ok: true, text: tr('Файл занятия скачан.') });
    } catch {
      if (live.current) setMsg({ ok: false, text: tr('Не удалось передать файл. Попробуйте еще раз.') });
    } finally {
      if (live.current) setBusy(false);
    }
  }

  async function open(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    const own = ++reading.current;
    setPlan(null);
    setProblem(null);
    let result: ReturnType<typeof readPlan> = { problem: 'invalid' };
    try { if (file.size <= PLAN_MAX_BYTES) result = readPlan(await file.text(), slot); } catch { /* файл не читается */ }
    input.value = ''; // тот же файл можно выбрать еще раз
    if (!live.current || own !== reading.current) return;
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
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void send()}>
          {telegram ? tr('Передать файл занятия') : tr('Скачать файл занятия')}
        </button>
        {msg && <p className={msg.ok ? 'ks-ok' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      </div>
      <div className="ks-card">
        <label className="field">{tr('Файл плана из Touchline')}
          <input type="file" accept=".json,application/json" onChange={e => void open(e.currentTarget)} />
        </label>
        <p className="ks-muted">{tr('План виден, пока открыт этот экран. В журнал и на сервер он не записывается.')}</p>
        {problem && <p className="error" role="alert">{problem === 'mismatch'
          ? tr('План составлен для другого занятия: не совпадает группа, дата, время или число игроков. Выберите другой файл.')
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
