import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useConfirm } from '../ui/ConfirmSheet';
import { dirtyGuard, useDirtyGuard } from '../nav';
import { fmtDate, playerTeam, today } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { seasonStart } from '../lib/seasonStats';
import { supabase } from '../lib/supabase';
import { statusLabel, statusTone, type PlayerStatus } from '../lib/playerStatus';
import { Pill } from '../ui/components';
import PlayerGroupSince from './PlayerGroupSince';
import PlayerTransferGroup from './PlayerTransferGroup';
import { missingPlayerRpc } from '../lib/playerTransferRpc';
import { tr } from '../i18n';
import { loadSexField, type Sex } from '../lib/playerSex';

export interface PlayerForm {
  id?: string;
  full_name: string;
  first_name: string | null;
  last_name: string | null;
  primary_position: string | null;
  jersey_number: number | null;
  jersey_team: string | null;
  jersey_season_start: string | null;
  birth_date: string | null;
  group_id: string | null;
  status: PlayerStatus;
  external_id?: string | null; // есть у гостей и игроков из импорта: у них ограничение по дате действует только при заданной дате вступления (0255)
  joined_on?: string | null; // 0251: дата вступления; undefined = колонка еще не загружена (миграция не применена), поле скрыто
}
interface GroupRow { id: string; name: string }
interface ProfileChange { field: 'first_name' | 'last_name' | 'primary_position'; old_value: string | null; new_value: string | null; changed_at: string }
interface JerseyChange { number: number; team: string; season_start: string; valid_from: string; valid_to: string | null }

const FIELD_LABEL: Record<ProfileChange['field'], string> = { first_name: tr('Имя'), last_name: tr('Фамилия'), primary_position: tr('Позиция') };
const dash = (v: string | null) => (v && v.trim() ? v : '—');

const SAVE_FAILED = tr('Не удалось сохранить. Попробуйте еще раз.');
// Ошибка базы → понятный текст. Технические подробности (SQLSTATE, имена ограничений) пользователю не показываем.
function saveErrorText(message: string): string {
  if (message === 'PLAYER_GROUP_CHANGED') return tr('Группа игрока изменилась. Откройте карточку заново перед сохранением.');
  if (/forbidden|permission denied|row-level security/i.test(message)) return tr('Нет прав на сохранение.');
  if (/group belongs to another club/i.test(message)) return tr('Группа не относится к клубу игрока.');
  if (/invalid joined_on/i.test(message)) return tr('Дата вступления вне допустимых границ (не раньше 2020 года и не позже чем через год).');
  if (/player not found/i.test(message)) return tr('Игрок не найден. Обновите список.');
  return SAVE_FAILED;
}

// Форма ребенка для администратора: правка и добавление. Права проверяет база (политика players_admin_write).
export default function PlayerEdit({ initial, groups, clubId, onDone, onCancel, onTransferred, actorId, isActorCurrent }: { initial: PlayerForm; groups: GroupRow[]; clubId: string | null; onDone: () => void; onCancel: () => void; onTransferred?: (groupId: string, jerseyReset: boolean) => void; actorId?: string; isActorCurrent?: () => boolean }) {
  const { ask, dialog } = useConfirm();
  const joinedInput = useRef<HTMLInputElement>(null);
  const focusJoined = useRef(false);
  const mounted = useRef(true);
  const currentSeason = seasonStart(today());
  const groupName = (id: string | null) => groups.find(g => g.id === id)?.name ?? null;
  const [lastTransfer, setLastTransfer] = useState<{ gid: string; reset: boolean } | null>(null);
  const baseline = lastTransfer ? { ...initial, group_id: lastTransfer.gid, ...(lastTransfer.reset ? { jersey_number: null, jersey_team: null, jersey_season_start: null } : {}) } : initial;
  const initialTeam = playerTeam(groupName(baseline.group_id));
  const initialJersey = baseline.jersey_number !== null && baseline.jersey_team === initialTeam && baseline.jersey_season_start === currentSeason ? baseline.jersey_number : null;
  const initialJerseyText = initialJersey === null ? '' : String(initialJersey);
  const startForm: PlayerForm = { ...baseline, jersey_number: initialJersey, jersey_team: initialTeam, jersey_season_start: currentSeason, ...(!initial.id && initial.joined_on === null && !initial.external_id ? { joined_on: tbilisiToday() } : {}) };
  const [f, setF] = useState<PlayerForm>(startForm);
  const [jersey, setJersey] = useState(initialJerseyText);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  // Когда основные данные подтверждены сервером, повторяем только пол по ID
  // уже сохраненной записи, а не создание игрока или смену группы.
  const [sexRetry, setSexRetry] = useState<{ id: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 0364: перевод в другую группу идет отдельным экраном; если функции в базе нет, поле «Группа» работает по-старому
  const [transferMissing, setTransferMissing] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const transferAvailable = useRef(false);
  const [dup, setDup] = useState<string | null>(null); // найден игрок с таким же именем: нужно подтверждение
  const [history, setHistory] = useState<{ fields: ProfileChange[]; jerseys: JerseyChange[] } | null>(null);
  // #864: пол для подписей «Играла / Не играла». null — поле еще не загружено или колонки нет (миграция 0335 не применена): поле скрыто
  const [sexStart, setSexStart] = useState<Sex | '' | null>(null);
  const [sex, setSex] = useState<Sex | ''>('');
  const [sexLoading, setSexLoading] = useState(true); // место поля занято до ответа, форма не прыгает
  const playerId = initial.id ?? null;
  const isNew = !playerId;
  const showJoined = initial.joined_on !== undefined; // 0255: и гостям, и импортным (пусто = ограничения нет)
  const team = playerTeam(groupName(f.group_id));
  const lockSavedFields = busy || sexRetry !== null;
  const transferLocked = lockSavedFields || JSON.stringify(f) !== JSON.stringify(startForm) || jersey !== initialJerseyText || (sexStart !== null && sex !== sexStart);
  useDirtyGuard(transferLocked);

  // Снять флаг в самом коммите размонтирования, до запоздавшего ответа сервера.
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (busy || !focusJoined.current) return;
    focusJoined.current = false;
    joinedInput.current?.focus();
  }, [busy]);
  const finishIfMounted = () => {
    if (mounted.current) onDone();
  };

  useEffect(() => {
    let live = true;
    void loadSexField(initial.id ?? null).then(r => {
      if (!live) return;
      setSexLoading(false);
      if (!r.available) return;
      setSexStart(r.sex ?? '');
      setSex(r.sex ?? '');
    });
    return () => {
      live = false;
    };
  }, [initial.id]);

  useEffect(() => {
    if (!initial.id) return;
    let live = true;
    void (async () => {
      try {
        const [ph, jh] = await Promise.all([
          supabase.from('player_profile_history').select('field, old_value, new_value, changed_at').eq('player_id', initial.id).order('changed_at', { ascending: false }).limit(20),
          supabase.from('player_jersey_history').select('number, team, season_start, valid_from, valid_to').eq('player_id', initial.id).order('valid_from', { ascending: false }).limit(20),
        ]);
        if (!live) return;
        if (ph.error || jh.error) return setHistory({ fields: [], jerseys: [] });
        setHistory({ fields: (ph.data ?? []) as ProfileChange[], jerseys: (jh.data ?? []) as JerseyChange[] });
      } catch (e) {
        console.error('PlayerEdit.history', e);
        if (live) setHistory({ fields: [], jerseys: [] });
      }
    })();
    return () => {
      live = false;
    };
  }, [initial.id]);

  const setGroup = (id: string) => {
    const oldTeam = playerTeam(groupName(f.group_id));
    const newTeam = playerTeam(groupName(id || null));
    setF({ ...f, group_id: id || null, ...(newTeam !== oldTeam ? { jersey_number: null, jersey_team: null, jersey_season_start: null } : {}) });
    if (newTeam !== oldTeam) setJersey('');
  };

  const saveSex = async (id: string) => {
    let confirmed = false;
    try {
      const r = await supabase.from('players').update({ sex: sex || null }).eq('id', id).select('id');
      // UPDATE может успешно завершиться без затронутых строк (например, после смены прав).
      confirmed = !r.error && r.data?.some(row => row.id === id) === true;
    } catch {
      // Ответ мог потеряться после записи. Повтор того же значения для того же ID безопасен.
    }
    if (!confirmed && mounted.current) {
      setSexRetry({ id });
      setDup(null);
      setError(tr('Данные сохранены, но пол не сохранился. Попробуйте еще раз.'));
    }
    return confirmed;
  };

  const save = async () => {
    if (saving.current || transferOpen || isActorCurrent?.() === false) return;
    if (sexRetry) {
      if (!sexRetry.id) return;
      saving.current = true;
      setBusy(true);
      try {
        if (await saveSex(sexRetry.id)) finishIfMounted();
      } finally {
        saving.current = false;
        setBusy(false);
      }
      return;
    }
    const first = (f.first_name ?? '').trim();
    const last = (f.last_name ?? '').trim();
    const position = (f.primary_position ?? '').trim();
    if (position.length > 40) return setError(tr('Позиция — не больше 40 символов.'));
    let full: string;
    if (first && last) full = `${last} ${first}`;
    else if (!first && !last) {
      full = f.full_name.trim();
      if (isNew || full.length < 3) return setError(tr('Введите фамилию и имя.'));
    } else {
      return setError(tr('Заполните и фамилию, и имя, либо оставьте оба поля пустыми.'));
    }
    let number: number | null = null;
    const jerseyText = jersey.trim();
    if (jerseyText) {
      if (!/^[0-9]{1,2}$/.test(jerseyText) || Number(jerseyText) < 1 || Number(jerseyText) > 99) return setError(tr('Номер — целое число от 1 до 99.'));
      if (!team) return setError(tr('Для индивидуальных и вратарских групп номера нет.'));
      number = Number(jerseyText);
    }
    if (isNew && !clubId) return setError(tr('Не удалось определить клуб.'));
    saving.current = true;
    setBusy(true);
    setError(null);
    let saved = false;
    try {
      if (isNew && !dup) {
        const norm = full.replace(/[%_\\]/g, m => '\\' + m).replace(/ё/gi, '_');
        const same = await supabase.from('players').select('full_name, status, groups(name)').ilike('full_name', norm).limit(3);
        if (!same.error && (same.data ?? []).length > 0) {
          const p = (same.data as unknown as { full_name: string; status: string; groups: { name: string } | null }[])[0];
          setDup(tr('{full_name} ({x}, {x2})', { full_name: p.full_name, x: p.groups?.name ?? tr('без группы'), x2: statusLabel(p.status).toLowerCase() }));
          return;
        }
      }
      const sendJoined = showJoined && (isNew || (f.joined_on ?? null) !== (initial.joined_on ?? null));
      if (sendJoined && f.joined_on) {
        const day = tbilisiToday();
        const cutoff = String(Number(day.slice(0, 4)) - 1) + (day.endsWith('-02-29') ? '-02-28' : day.slice(4));
        if (f.joined_on < cutoff) {
          const confirmed = await ask({
            title: tr('Проверьте дату вступления'),
            lines: [[tr('Дата вступления'), fmtDate(f.joined_on)]],
            note: tr('С этой даты игрок может появиться в списках посещаемости за прошлые занятия.'),
            cancelLabel: tr('Исправить дату'),
            confirmLabel: tr('Все верно'),
          });
          if (!confirmed) {
            focusJoined.current = true;
            return;
          }
        }
      }
      // Одна серверная транзакция (0209, И2.4а): игрок, профиль и абонемент текущего месяца при смене группы.
      // Любая ошибка откатывает все. Повтор номера в команде допустим (0279).
      const args = {
        p_id: playerId,
        p_club: playerId ? null : clubId,
        // дата вступления: новому игроку всегда, при правке только если ее изменили (ключа нет — сервер дату не трогает)
        p_row: { full_name: full, birth_date: f.birth_date || null, group_id: f.group_id || null, status: isNew ? 'active' : f.status, ...(sendJoined ? { joined_on: f.joined_on || null } : {}) },
        p_profile: { first_name: first || null, last_name: last || null, primary_position: position || null, jersey_number: number },
      };
      let r;
      if (playerId) {
        const auth = await supabase.auth.getSession();
        const session = auth.data.session;
        if (!mounted.current || isActorCurrent?.() === false) return;
        if (auth.error || !session?.user?.id || !session.access_token || (actorId && session.user.id !== actorId)) {
          setError(tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.'));
          return;
        }
        const bound = { Authorization: `Bearer ${session.access_token}` };
        r = await supabase.rpc('player_save_group_checked', { ...args, p_expected_group: baseline.group_id, p_keep_jersey: jersey === initialJerseyText }).setHeader('Authorization', bound.Authorization);
        if (!mounted.current || isActorCurrent?.() === false) return;
        if (r.error && !transferAvailable.current && missingPlayerRpc(r.error, 'player_save_group_checked')) {
          // Before 0364 only: retain ordinary profile saves, never submit a group loaded from a different record.
          const row = await supabase.from('players').select('id, group_id').eq('id', playerId).maybeSingle();
          const again = await supabase.auth.getSession();
          if (!mounted.current || isActorCurrent?.() === false) return;
          if (row.error) { setError(SAVE_FAILED); return; }
          if (row.data?.id !== playerId || (row.data.group_id ?? null) !== baseline.group_id) {
            setError(saveErrorText('PLAYER_GROUP_CHANGED')); return;
          }
          if (again.error || again.data.session?.user?.id !== session.user.id) {
            setError(tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.'));
            return;
          }
          setTransferMissing(true);
          r = await supabase.rpc('player_save', args).setHeader('Authorization', bound.Authorization);
        } else if (!r.error) {
          transferAvailable.current = true;
        }
      } else {
        r = await supabase.rpc('player_save', args);
      }
      if (!mounted.current || isActorCurrent?.() === false) return;
      if (r.error) {
        console.error('player_save', r.error);
        setError(saveErrorText(r.error.message));
        return;
      }
      // #864: пол пишется отдельно и только при изменении (политика players_admin_write).
      // player_save возвращает UUID записи; для существующего игрока ID уже известен.
      const sexChanged = sexStart !== null && sex !== sexStart;
      const savedId = playerId ?? (typeof r.data === 'string' && r.data.length > 0 ? r.data : null);
      if (!sexChanged) {
        saved = true;
      } else if (savedId) {
        saved = await saveSex(savedId);
      } else {
        // Сервер подтвердил создание, но без ID невозможно безопасно повторить запрос.
        setSexRetry({ id: null });
        setDup(null);
        setError(tr('Игрок сохранен, но пол не сохранился. Откройте карточку из списка и задайте пол.'));
      }
    } catch (e) {
      // сбой сети или иной отклоненный Promise: форма остается с введенными значениями, подробности только в консоль
      console.error('PlayerEdit.save', e);
      setError(SAVE_FAILED);
    } finally {
      saving.current = false;
      setBusy(false);
    }
    if (saved) finishIfMounted();
  };

  const finishTransfer = (gid: string, reset: boolean) => {
    if (!mounted.current || isActorCurrent?.() === false) return;
    setLastTransfer({ gid, reset });
    const teamAfter = playerTeam(groupName(gid));
    setF(cur => ({ ...cur, group_id: gid, jersey_team: teamAfter, ...(reset ? { jersey_number: null } : {}) }));
    if (reset) setJersey('');
    setTransferOpen(false);
    onTransferred?.(gid, reset);
  };

  const historyLines = history
    ? [
        ...history.fields.map(h => ({ key: `f|${h.changed_at}|${h.field}`, at: h.changed_at, text: `${FIELD_LABEL[h.field]}: ${dash(h.old_value)} → ${dash(h.new_value)}` })),
        ...history.jerseys.map(h => ({ key: `j|${h.valid_from}|${h.number}`, at: h.valid_from, text: `${tr('Номер {number}: {team}, сезон с {from}', { number: h.number, team: h.team, from: fmtDate(h.season_start) })}${h.valid_to ? tr(', снят {x}', { x: fmtDate(h.valid_to.slice(0, 10)) }) : tr(' — действует')}` })),
      ].sort((a, b) => b.at.localeCompare(a.at))
    : [];

  return (
    <section className="ks-card">
      <fieldset hidden={transferOpen} disabled={transferOpen} style={{ border: 0, padding: 0, margin: 0, minInlineSize: 0 }}>
      <h1>{isNew && !sexRetry ? tr('Новый ребенок') : tr('Данные ребенка')}</h1>
      {lastTransfer && <p role="status">{tr('Готово. Группа игрока обновлена.')}</p>}
      <label className="field">
        {tr('Фамилия')}
        <input disabled={lockSavedFields} value={f.last_name ?? ''} onChange={e => { setDup(null); setF({ ...f, last_name: e.target.value || null }); }} autoComplete="off" />
      </label>
      <label className="field">
        {tr('Имя')}
        <input disabled={lockSavedFields} value={f.first_name ?? ''} onChange={e => { setDup(null); setF({ ...f, first_name: e.target.value || null }); }} autoComplete="off" />
      </label>
      {!isNew && !f.first_name && !f.last_name && (
        <label className="field">
          {tr('Сохраненное полное имя')}
          <input disabled={lockSavedFields} value={f.full_name} onChange={e => { setDup(null); setF({ ...f, full_name: e.target.value }); }} autoComplete="off" />
        </label>
      )}
      <label className="field">
        {tr('Основная позиция')}
        <input disabled={lockSavedFields} value={f.primary_position ?? ''} onChange={e => setF({ ...f, primary_position: e.target.value || null })} placeholder={tr('например, вратарь')} autoComplete="off" />
      </label>
      {sexLoading && (
        <div className="field" aria-hidden="true" data-testid="sex-loading">
          {tr('Пол')}
          <select disabled />
          <span className="muted" style={{ fontSize: 13 }}>{tr('У девочек в матчах пишется «Играла» и «Не играла».')}</span>
        </div>
      )}
      {sexStart !== null && (
        <label className="field">
          {tr('Пол')}
          <select disabled={busy || sexRetry?.id === null} aria-label={tr('Пол')} value={sex} onChange={e => setSex(e.target.value as Sex | '')}>
            <option value="">{tr('Не указан')}</option>
            <option value="m">{tr('Мальчик')}</option>
            <option value="f">{tr('Девочка')}</option>
          </select>
          <span className="muted" style={{ fontSize: 13 }}>{tr('У девочек в матчах пишется «Играла» и «Не играла».')}</span>
        </label>
      )}
      <label className="field">
        {tr('Дата рождения')}
        <input disabled={lockSavedFields} type="date" value={f.birth_date ?? ''} onChange={e => setF({ ...f, birth_date: e.target.value || null })} />
      </label>
      {showJoined && (
        <label className="field">
          {tr('Дата вступления')}
          <input disabled={lockSavedFields} ref={joinedInput} type="date" aria-label={tr('Дата вступления')} value={f.joined_on ?? ''} onChange={e => setF({ ...f, joined_on: e.target.value || null })} />
          <span className="muted" style={{ fontSize: 13 }}>{tr('С этой даты игрок попадает в отметки и долги.')} {initial.external_id ? tr('Если пусто, ограничения по дате нет: игрок считается с самого начала.') : tr('Если пусто, считается день добавления игрока.')}</span>
        </label>
      )}
      <label className="field">
        {tr('Группа')}
        <select disabled={lockSavedFields || (!isNew && !transferMissing)} value={f.group_id ?? ''} onChange={e => setGroup(e.target.value)}>
          <option value="">{tr('Без группы')}</option>
          {groups.map(g => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        {tr('Игровой номер')}
        <input type="number" min={1} max={99} inputMode="numeric" aria-label={tr('Игровой номер')} value={jersey} disabled={lockSavedFields || !team} onChange={e => setJersey(e.target.value)} />
        <span className="muted" style={{ fontSize: 13 }}>
          {team ? tr('Команда: {team} · сезон с {x}', { team, x: fmtDate(currentSeason) }) : tr('Для индивидуальных и вратарских групп номера нет.')}
        </span>
      </label>
      {/* #707: статус меняется только в карточке игрока (player_set_status: журнал, дата, причина); новый игрок всегда активный */}
      {!isNew && (
        <div className="field">
          {tr('Статус')}
          <span><Pill tone={statusTone(f.status)} dot>{statusLabel(f.status)}</Pill></span>
          <span className="muted" style={{ fontSize: 13 }}>{tr('Паузу, уход и возвращение ставьте в карточке игрока: там сохраняется история и причина.')}</span>
        </div>
      )}
      {dialog}
      {dup && <p className="error">{tr('Игрок с таким именем уже есть: {dup}. Если это другой ребенок, нажмите «Все равно добавить».', { dup })}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="ks-btns">
        {sexRetry?.id !== null && (
          <button className="ks-btn" disabled={busy} onClick={() => void save()}>
            {sexRetry ? tr('Повторить сохранение пола') : dup ? tr('Все равно добавить') : tr('Сохранить')}
          </button>
        )}
        <button className="ks-btn secondary" disabled={busy} onClick={sexRetry ? () => dirtyGuard.leave(finishIfMounted) : onCancel}>
          {sexRetry ? tr('Закрыть') : tr('Отмена')}
        </button>
      </div>
      </fieldset>
      {playerId && !sexRetry && !transferMissing && (
        <PlayerTransferGroup playerId={playerId} playerName={f.full_name} groups={groups} currentGroupId={baseline.group_id}
          locked={transferLocked} openPanel={transferOpen} onPanelChange={setTransferOpen} onDone={finishTransfer}
          actorId={actorId} isActorCurrent={isActorCurrent}
          onAvailable={() => { transferAvailable.current = true; }} onMissing={() => { if (transferAvailable.current) return false; setTransferMissing(true); return true; }} />
      )}
      {playerId && !sexRetry && !transferOpen && <PlayerGroupSince playerId={playerId} groups={groups} />}
      {!transferOpen && historyLines.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary>{tr('История изменений')}</summary>
          <ul className="ks-list" style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
            {historyLines.map(h => (
              <li key={h.key} className="ks-slot">
                <span className="ks-slot-main">{h.text}</span>
                <span className="muted">{fmtDate(h.at.slice(0, 10))}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
