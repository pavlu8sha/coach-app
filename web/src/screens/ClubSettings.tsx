import ClubPassportEditor from './ClubPassportEditor';
import ClubColor from './ClubColor';
import ClubCurrency from './ClubCurrency';
import ClubDebtStart from './ClubDebtStart';
import ClubTimeZone from './ClubTimeZone';
import { BRAND_COLOR_KEY } from '../lib/clubColor';
import { SettingHistory } from './SettingHistory';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { useDirtyGuard } from '../nav';
import { useEffect, useRef, useState } from 'react';
import { useApplyGroupOrder, useRefreshGroupOrder } from '../lib/groupOrder';
import { CAMPS_SIGNUP_NOTIFY_KEY, CHAMP_FEE_KEY, MATCH_DURATION_KEY, SETTINGS, campSignupNotifyOn, settingError, settingToSave, settingFlagOn, settingText, useClubSettings, type SettingDef, type SettingValues } from '../lib/clubSettings';
import { useOwnsClub } from '../lib/ownerAccess';
import { writeSetting } from '../lib/settingWrite';
import { Pill, SwitchRow } from '../ui/components';
import { Loading } from './Message';
import { tr } from '../i18n';

// «Настройки клуба» (#339): общие значения, которые раньше были зашиты в код или стояли в старом приложении.
// В поле всегда стоит действующее значение. Пустое поле и «По умолчанию» убирают запись и возвращают значение по умолчанию.

function Row({ def, scope = '', title, saved, clubId, resetLabel = tr('По умолчанию'), resetText = tr('Команда снова берет общее значение.'), showDefault = true, onSaved }: {
  def: SettingDef; scope?: string; title?: string; saved: string | undefined; clubId: string; resetLabel?: string; resetText?: string; showDefault?: boolean; onSaved: () => void;
}) {
  const applyOrder = useApplyGroupOrder();
  const custom = saved !== undefined && saved.trim() !== '';
  const effective = custom ? saved!.trim() : def.def;
  const [value, setValue] = useState(effective);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Поле подстраивается под действующее значение только когда оно изменилось (после сохранения или сброса),
  // но не при первом показе: иначе отложенный эффект мог бы стереть уже введенный текст.
  const prev = useRef(effective);
  useEffect(() => {
    if (prev.current === effective) return;
    prev.current = effective;
    setValue(effective);
  }, [effective]);
  useDirtyGuard(value.trim() !== effective);
  const inputId = `setting-${def.key}-${scope}`;
  const defText = def.def === '' ? (def.emptyLabel ?? tr('не задано')) : def.def;
  const savedError = custom ? settingError(def, saved!.trim()) : null;

  const remove = async (okText: string) => {
    setBusy(true);
    setMsg(null);
    const r = await writeSetting(clubId, def.key, scope, null);
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: tr('Не удалось вернуть значение по умолчанию.') });
    if (def.key === 'groups.order' && !scope) applyOrder(clubId, '');
    setValue(def.def);
    setMsg({ ok: true, text: okText });
    onSaved();
  };
  const save = async () => {
    const raw = value.trim();
    if (raw === '') return void remove(showDefault ? tr('Действует значение по умолчанию.') : tr('Значение убрано.'));
    const bad = settingError(def, raw);
    if (bad) return setMsg({ ok: false, text: bad });
    const text = settingToSave(def, raw);
    setBusy(true);
    setMsg(null);
    const r = await writeSetting(clubId, def.key, scope, text);
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: tr('Не удалось сохранить. Проверьте, что вы вошли как администратор.') });
    if (def.key === 'groups.order' && !scope) applyOrder(clubId, text);
    setValue(text);
    setMsg({ ok: true, text: tr('Сохранено.') });
    onSaved();
  };

  return (
    <div className="ks-card">
      <div className="ks-line" style={{ alignItems: 'flex-start', gap: 8 }}>
        <label htmlFor={inputId} style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--ks-text, inherit)', overflowWrap: 'anywhere' }}>{title ?? def.title}</label>
        <Pill tone={custom ? 'primary' : 'neutral'}>{custom ? tr('свое') : showDefault ? tr('по умолчанию') : tr('общее')}</Pill>
      </div>
      {def.hint && showDefault && <p className="muted" style={{ margin: '4px 0 0' }}>{def.hint}</p>}
      {savedError && <p className="error" style={{ margin: '4px 0 0' }}>{tr('Сохраненное значение недопустимо: {savedError}', { savedError })}</p>}
      <div className="field" style={{ marginTop: 10 }}>
        {def.kind === 'list'
          ? <ExpandableTextarea id={inputId} label={title ?? def.title} hideLabel rows={3} value={value} onChange={setValue} />
          : <input id={inputId} inputMode={def.integer ? 'numeric' : 'decimal'} value={value} onChange={e => setValue(e.target.value)} />}
      </div>
      <div className="two" style={{ marginTop: 10 }}>
        <button type="button" className="ks-btn" disabled={busy} onClick={() => void save()}>{tr('Сохранить')}</button>
        {custom && <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void remove(showDefault ? tr('Действует значение по умолчанию.') : resetText)}>{resetLabel}</button>}
      </div>
      {custom && showDefault && <p className="muted" style={{ margin: '8px 0 0' }}>{tr('По умолчанию: {defText}', { defText })}</p>}
      {!custom && showDefault && def.def === '' && <p className="muted" style={{ margin: '8px 0 0' }}>{tr('Сейчас: {defText}', { defText })}</p>}
      {msg && <p className={msg.ok ? 'muted' : 'error'} style={{ margin: '8px 0 0' }}>{msg.text}</p>}
    </div>
  );
}

function FlagRow({ def, savedOn, inherited, clubId, onSaved }: { def: SettingDef; savedOn: boolean; inherited: boolean; clubId: string; onSaved: () => void }) {
  const [checked, setChecked] = useState(savedOn);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const prev = useRef(savedOn);
  useEffect(() => {
    if (prev.current === savedOn) return;
    prev.current = savedOn;
    setChecked(savedOn);
  }, [savedOn]);
  const inputId = `setting-${def.key}`;
  const toggle = async (next: boolean) => {
    if (busy) return;
    const failText = def.ownerOnly ? tr('Не удалось сохранить настройку.') : next ? tr('Не удалось включить уведомления.') : tr('Не удалось выключить уведомления.');
    setBusy(true);
    setMsg(null);
    try {
      const r = await writeSetting(clubId, def.key, '', next ? 'on' : 'off');
      if (r.error) return setMsg({ ok: false, text: failText });
      setChecked(next);
      setMsg({ ok: true, text: next ? tr('Включено.') : tr('Выключено.') });
      onSaved();
    } catch {
      setMsg({ ok: false, text: failText });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ks-card">
      <div className="ks-line" style={{ alignItems: 'flex-start', gap: 8 }}>
        <span style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--ks-text, inherit)', overflowWrap: 'anywhere' }}>{def.title}</span>
        <Pill tone={checked ? 'primary' : 'neutral'}>{checked ? tr('включено') : tr('выключено')}</Pill>
      </div>
      {def.hint && <p className="muted" style={{ margin: '4px 0 0' }}>{def.hint}</p>}
      <div style={{ marginTop: 10, opacity: busy ? 0.6 : 1 }}>
        <SwitchRow id={inputId} label={def.flagLabel ?? tr('Включить уведомления')} checked={checked} disabled={busy} onChange={v => void toggle(v)} />
      </div>
      {inherited && <p className="muted" style={{ margin: '8px 0 0' }}>{tr('Пока действует общая настройка уведомлений по сборам.')}</p>}
      {msg && <p className={msg.ok ? 'muted' : 'error'} style={{ margin: '8px 0 0' }}>{msg.text}</p>}
    </div>
  );
}

interface TeamLabels { heading: string; team: string; value: string; add: string; reset: string; placeholder: string }
const FEE_LABELS: TeamLabels = { heading: tr('Свои значения команд'), team: tr('Команда'), get value() { return tr('Взнос, ₾'); }, add: tr('Добавить'), reset: tr('Команда снова берет общий взнос.'), placeholder: tr('Например U13-A') };
const DURATION_LABELS: TeamLabels = { heading: tr('Своя длительность матча у команд'), team: tr('Команда (длительность матча)'), value: tr('Длительность, минут'), add: tr('Добавить длительность'), reset: tr('Команда снова берет общую длительность.'), placeholder: tr('Например U8') };

// Свои значения настройки по командам (область = название команды): взнос за чемпионат (matches.champFee) и длительность матча (matches.durationMin).
function TeamValues({ settingKey, labels, clubId, teams, onSaved }: { settingKey: string; labels: TeamLabels; clubId: string; teams: Record<string, string>; onSaved: () => void }) {
  const [team, setTeam] = useState('');
  const [fee, setFee] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useDirtyGuard(team.trim() !== '' || fee.trim() !== '');
  const def = SETTINGS.find(s => s.key === settingKey)!;
  const add = async () => {
    const t = team.trim();
    const bad = settingError({ ...def, def: '0' }, fee); // def не пустой: пустое поле здесь не «не задано», а ошибка
    if (!t) return setMsg({ ok: false, text: tr('Укажите команду.') });
    if (bad || fee.trim() === '') return setMsg({ ok: false, text: bad ?? tr('Нужно число.') });
    setBusy(true);
    setMsg(null);
    const r = await writeSetting(clubId, settingKey, t, settingToSave(def, fee));
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: tr('Не удалось сохранить.') });
    setTeam('');
    setFee('');
    setMsg({ ok: true, text: tr('Сохранено.') });
    onSaved();
  };
  return (
    <>
      <h3 className="ks-section-title">{labels.heading}</h3>
      {Object.entries(teams).sort(([a], [b]) => a.localeCompare(b, 'ru', { numeric: true })).map(([t, v]) => (
        <Row key={t} def={def} scope={t} title={t} saved={v} clubId={clubId} resetLabel={tr('К общему')} resetText={labels.reset} showDefault={false} onSaved={onSaved} />
      ))}
      <div className="ks-card">
        <b style={{ fontSize: '1rem' }}>{tr('Добавить свое значение команды')}</b>
        <label className="field">{labels.team}<input value={team} placeholder={labels.placeholder} onChange={e => setTeam(e.target.value)} /></label>
        <label className="field">{labels.value}<input inputMode={def.integer ? 'numeric' : 'decimal'} value={fee} onChange={e => setFee(e.target.value)} /></label>
        <button type="button" className="ks-btn" style={{ marginTop: 10 }} disabled={busy} onClick={() => void add()}>{labels.add}</button>
        {msg && <p className={msg.ok ? 'muted' : 'error'} style={{ margin: '8px 0 0' }}>{msg.text}</p>}
      </div>
    </>
  );
}

export default function ClubSettings() {
  const s = useClubSettings(undefined, true);
  const isOwner = useOwnsClub(s.clubId);
  const [historyVersion, setHistoryVersion] = useState(0);
  const saved = () => {
    setHistoryVersion(v => v + 1);
    s.reload();
  };
  const refreshOrder = useRefreshGroupOrder();
  useEffect(() => { refreshOrder(); }, [refreshOrder]);
  if (!s.loaded) return <Loading title={tr('Настройки клуба')} />;
  if (s.error) return (
    <main className="page">
      <p role="alert" className="error">{tr('Не удалось прочитать настройки клуба.')}</p>
      <button type="button" className="ks-btn" onClick={() => { s.reload(); refreshOrder(); }}>{tr('Повторить')}</button>
    </main>
  );
  if (!s.clubId) return <main className="page"><p className="error">{tr('Клуб не найден.')}</p></main>;
  const general = SETTINGS.filter(d => d.kind !== 'flag');
  const groups = [...new Set(general.map(x => x.group))];
  // Все переключатели уведомлений в одном разделе, по группам в порядке списка SETTINGS.
  const flags = SETTINGS.filter(d => d.kind === 'flag' && !d.ownerOnly);
  const ownerFlags = isOwner ? SETTINGS.filter(d => d.kind === 'flag' && d.ownerOnly) : [];
  const flagGroups = [...new Set(flags.map(x => x.group))];
  const values: SettingValues = s.values;
  return (
    <main className="page">
      <h1>{tr('Настройки клуба')}</h1>
      <p className="muted" style={{ marginBottom: 12 }}>{tr('Общие значения для всего приложения. Цены, расписание и реквизиты оплаты правятся в своих разделах.')}</p>
      <SettingHistory club={s.clubId} version={historyVersion} />
      <ClubPassportEditor clubId={s.clubId} />
      <ClubCurrency clubId={s.clubId} onSaved={saved} />
      <ClubTimeZone clubId={s.clubId} onSaved={saved} />
      <ClubDebtStart clubId={s.clubId} onSaved={saved} />
      <ClubColor clubId={s.clubId} saved={values[BRAND_COLOR_KEY]} onSaved={saved} />
      <section aria-labelledby="club-notifications-title">
        <h2 id="club-notifications-title" className="ks-section-title">{tr('Уведомления')}</h2>
        {flagGroups.map(g => (
          <div key={g}>
            <h3 className="muted">{g}</h3>
            {flags.filter(d => d.group === g).map(d => d.key === CAMPS_SIGNUP_NOTIFY_KEY
              ? <FlagRow key={d.key} def={d} savedOn={campSignupNotifyOn(values)} inherited={values[d.key] === undefined} clubId={s.clubId!} onSaved={saved} />
              : <FlagRow key={d.key} def={d} savedOn={settingFlagOn(values[d.key])} inherited={false} clubId={s.clubId!} onSaved={saved} />)}
          </div>
        ))}
      </section>
      {ownerFlags.length > 0 && (
        <section aria-labelledby="club-owner-flags-title">
          <h2 id="club-owner-flags-title" className="ks-section-title">{tr('Только для владельца')}</h2>
          {ownerFlags.map(d => <FlagRow key={d.key} def={d} savedOn={settingFlagOn(values[d.key])} inherited={false} clubId={s.clubId!} onSaved={saved} />)}
        </section>
      )}
      {groups.map(g => (
        <section key={g}>
          <h3 className="ks-section-title">{g}</h3>
          {general.filter(x => x.group === g).map(d => <Row key={d.key} def={d} saved={values[d.key]} clubId={s.clubId!} onSaved={saved} />)}
          {g === 'Матчи' && <TeamValues settingKey={CHAMP_FEE_KEY} labels={FEE_LABELS} clubId={s.clubId!} teams={s.scoped[CHAMP_FEE_KEY] ?? {}} onSaved={saved} />}
          {g === 'Матчи' && <TeamValues settingKey={MATCH_DURATION_KEY} labels={DURATION_LABELS} clubId={s.clubId!} teams={s.scoped[MATCH_DURATION_KEY] ?? {}} onSaved={saved} />}
        </section>
      ))}
      <p className="muted">{tr('Сейчас в «Экипировке»:')} {(() => { const pct = settingText(values, 'equip.discPct'); return pct === '0' ? tr('скидки нет') : tr('скидка {pct}% на новый заказ, если набор собран по правилам выше', { pct }); })()}.</p>
    </main>
  );
}
