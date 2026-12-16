import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';

export function EmergencyChoice({ player }: { player: string }) {
  const [state, setState] = useState('closed');
  async function choose(allow: boolean | null) {
    setState('loading');
    try {
      const { data, error } = await supabase.rpc('emergency_choice', { p: player, allow_contact: allow });
      if (error || !['mine', 'available', 'unavailable', 'taken'].includes(data)) throw new Error();
      setState(data);
    } catch { setState('error'); }
  }
  return <details className="ks-card" onToggle={e => {
    if (e.currentTarget.open && state !== 'loading') void choose(null);
  }}>
    <summary style={{ paddingBlock: 10 }}>{tr('Экстренная связь')}</summary>
    <p>{tr('Разрешите тренерам группы связаться с вами в Telegram в экстренной ситуации. Для ребенка можно выбрать один контакт. Вы можете убрать свой контакт в любое время.')}</p>
    {state === 'loading' && <p role="status">{tr('Загрузка…')}</p>}
    {state === 'error' && <p role="alert">{tr('Не удалось проверить контакт')}</p>}
    {state === 'taken' && <p>{tr('Другой родитель уже выбрал свой контакт.')}</p>}
    {state === 'unavailable' && <p>{tr('Проверьте имя пользователя в Telegram и согласие на передачу контакта тренеру.')}</p>}
    {state === 'mine' && <p>{tr('Вы выбрали свой Telegram. Доступ зависит от действующего согласия.')}</p>}
    {state === 'available' && <button className="ks-btn" onClick={() => void choose(true)}>{tr('Разрешить связь в Telegram')}</button>}
    {state === 'mine' && <button className="ks-btn secondary" onClick={() => void choose(false)}>{tr('Убрать мой контакт')}</button>}
    {state === 'error' && <button className="ks-btn secondary" onClick={() => void choose(null)}>{tr('Повторить')}</button>}
  </details>;
}

export function EmergencyContact({ group, player }: { group: string; player: string }) {
  const [state, setState] = useState<'idle' | 'loading' | 'failed' | 'missing' | 'ready'>('idle');
  const [handle, setHandle] = useState('');
  useEffect(() => {
    if (state !== 'loading') return;
    let active = true;
    async function load() {
      const { data, error } = await supabase.rpc('coach_emergency', { g: group, p: player });
      if (!active) return;
      if (error || (data !== null && !/^[a-zA-Z0-9_]{5,32}$/.test(data))) return setState('failed');
      if (!data) return setState('missing');
      setHandle(data);
      setState('ready');
    }
    void load().catch(() => { if (active) setState('failed'); });
    return () => { active = false; };
  }, [state, group, player]);
  useEffect(() => {
    const clear = () => { setHandle(''); setState('idle'); };
    document.addEventListener('visibilitychange', clear);
    const timeout = setTimeout(clear, 60000);
    return () => { clearTimeout(timeout); document.removeEventListener('visibilitychange', clear); };
  }, [state]);
  return <section className="ks-card">
    <h2>{tr('Экстренная связь')}</h2>
    {state === 'loading' && <p role="status">{tr('Загрузка…')}</p>}
    {state === 'failed' && <p role="alert">{tr('Не удалось проверить контакт')}</p>}
    {state === 'missing' && <p>{tr('Нет доступного контакта. Свяжитесь с администратором.')}</p>}
    {state === 'ready' ? <a className="ks-btn" href={'https://t.me/' + handle} target="_blank" rel="noreferrer noopener">{tr('Написать в Telegram')}</a>
      : state !== 'loading' && <button className="ks-btn secondary" onClick={() => setState('loading')}>
        {state === 'failed' ? tr('Повторить') : tr('Проверить контакт')}
      </button>}
  </section>;
}
