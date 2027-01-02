// Заглушка Supabase для тестов экранов: данные в памяти, запись вызовов. Подставляется вместо lib/supabase (vite.config.ts → test.alias).
// Вложенные выборки вида players(id, full_name, groups(name)) не разворачиваются: вложенные объекты кладутся в строки данных готовыми.
type Row = Record<string, any>;
export interface Call { kind: 'rpc' | 'insert' | 'upsert' | 'update' | 'delete'; name: string; args?: any }

export const fake = {
  db: {} as Record<string, Row[]>,
  calls: [] as Call[],
  rpc: {} as Record<string, (args: any) => any>, // имя функции → ответ (значение, либо { data, error })
  errors: {} as Record<string, string>,         // таблица → текст ошибки выборки
  rejects: {} as Record<string, string>,        // таблица → запрос отклоняется исключением (сбой сети)
  user: { id: 'u' } as { id: string } | null,
  hang: false, // запросы не отвечают: проверка экранов в состоянии загрузки
  rejectsNext: {} as Record<string, string>,    // таблица → ближайший запрос отклоняется исключением (сбой сети), потом запросы идут как обычно
  errorsNext: {} as Record<string, string>,     // таблица → ошибка только для ближайшего запроса (потом запросы идут как обычно)
  holds: {} as Record<string, { release: (result?: { error: { message: string } }) => void; promise: Promise<{ error: { message: string } } | undefined> }[]>, // таблица → ближайшие запросы ждут release (ответ можно подменить ошибкой)
  /** Ближайший запрос к таблице ждет: release() отпускает его (с ошибкой, если передана). Для проверки перекрывающихся загрузок. */
  hold(table: string) {
    let release!: (result?: { error: { message: string } }) => void;
    const promise = new Promise<{ error: { message: string } } | undefined>(ok => { release = ok; });
    (this.holds[table] ??= []).push({ release, promise });
    return { release };
  },
  reset() {
    this.rejectsNext = {};
    this.errorsNext = {};
    this.holds = {};
    this.db = {};
    this.calls = [];
    this.rpc = {};
    this.errors = {};
    this.rejects = {};
    this.user = { id: 'u' };
    this.hang = false;
  },
  /** Вызовы функций базы по имени (аргументы). */
  rpcCalls(name: string) {
    return this.calls.filter(c => c.kind === 'rpc' && c.name === name).map(c => c.args);
  },
  /** Платежи абонемента, записанные через payment_add (0214), в виде строки payments (без ключа); ключи: paymentKeys(). */
  paymentAdds() {
    return this.rpcCalls('payment_add').map((a: any) => ({ player_id: a.pid, amount: a.amt, paid_on: a.d, method: a.mth, ...(a.fm ? { for_month: a.fm } : {}) }));
  },
  paymentKeys() {
    return this.rpcCalls('payment_add').map((a: any) => a.req);
  },
  /** Записи в таблицу: insert/upsert/update/delete. */
  writes(table: string, kind?: Call['kind']) {
    return this.calls.filter(c => c.kind !== 'rpc' && c.name === table && (!kind || c.kind === kind)).map(c => c.args);
  },
};

export const SUPABASE_URL = 'http://fake.supabase';
export const configured = true;

function query(table: string): any {
  const filters: ((r: Row) => boolean)[] = [];
  const orders: { c: string; asc: boolean }[] = [];
  let op: Call['kind'] | 'select' = 'select';
  let payload: any;
  let returning = false;
  let exactCount = false;
  let lim = Infinity, from = 0, to = Infinity, single = false;

  let heldError: { message: string } | undefined;
  const run = () => {
    if (fake.rejects[table]) throw new Error(fake.rejects[table]);
    if (fake.rejectsNext[table]) {
      const message = fake.rejectsNext[table];
      delete fake.rejectsNext[table];
      throw new Error(message);
    }
    if (fake.errors[table]) return { data: null, error: { message: fake.errors[table] } };
    if (heldError) return { data: null, error: heldError };
    if (fake.errorsNext[table]) {
      const message = fake.errorsNext[table];
      delete fake.errorsNext[table];
      return { data: null, error: { message } };
    }
    // как в базе: pay_month — вычисляемый месяц платежа (for_month или месяц paid_on)
    const rows = op === 'select' && table === 'payments'
      ? (fake.db[table] ?? []).map((r: any) => ({ pay_month: r.for_month ?? (r.paid_on ? String(r.paid_on).slice(0, 7) + '-01' : undefined), ...r }))
      : fake.db[table] ?? [];
    const rowsOf = (p: any) => (Array.isArray(p) ? p : [p]);
    if (op === 'insert') {
      fake.calls.push({ kind: 'insert', name: table, args: payload });
      const inserted = rowsOf(payload).map((r: any) => ({ id: r.id ?? `fake-${Math.random().toString(36).slice(2)}`, ...r }));
      fake.db[table] = [...rows, ...inserted];
      return { data: returning ? (single ? inserted[0] ?? null : inserted) : null, error: null };
    }
    if (op === 'upsert') {
      fake.calls.push({ kind: 'upsert', name: table, args: payload });
      return { data: null, error: null };
    }
    if (op === 'update') {
      fake.calls.push({ kind: 'update', name: table, args: payload });
      // как PostgREST: применяет значения к строкам под фильтром; с .select() возвращает их (пусто = ни одной строки не обновлено)
      const hit = rows.filter(r => filters.every(f => f(r)));
      // без мутации исходных объектов: тесты делят константы-фикстуры между собой
      const changed = hit.map(r => ({ ...r, ...payload }));
      fake.db[table] = rows.map(r => { const i = hit.indexOf(r); return i < 0 ? r : changed[i]; });
      return { data: returning ? changed : null, error: null };
    }
    if (op === 'delete') {
      fake.calls.push({ kind: 'delete', name: table, args: undefined });
      fake.db[table] = rows.filter(r => !filters.every(f => f(r)));
      return { data: null, error: null };
    }
    let out = rows.filter(r => filters.every(f => f(r)));
    for (const o of [...orders].reverse()) out = [...out].sort((a, b) => (a[o.c] < b[o.c] ? -1 : a[o.c] > b[o.c] ? 1 : 0) * (o.asc ? 1 : -1));
    const total = out.length;
    out = out.slice(from, Math.min(to + 1, from + lim));
    return { data: single ? out[0] ?? null : out, error: null, count: exactCount ? total : out.length };
  };

  // запрос, взятый на удержание (fake.hold), ждет release; ответ данных берется в момент ответа, как у настоящей базы
  const q: any = {
    then: (res: any, rej: any) => {
      if (fake.hang) return new Promise(() => {}).then(res, rej);
      const held = op === 'select' ? fake.holds[table]?.shift() : undefined;
      const go = () => new Promise(ok => ok(run()));
      return (held ? held.promise.then(r => { heldError = r?.error; return go(); }) : go()).then(res, rej);
    },
  };
  q.setHeader = () => q;
  q.abortSignal = () => q;
  q.select = (_columns?: string, options?: { count?: string }) => { exactCount = options?.count === 'exact'; if (op === 'insert' || op === 'update' || op === 'upsert') returning = true; return q; };
  q.insert = (p: any) => ((op = 'insert'), (payload = p), q);
  q.upsert = (p: any) => ((op = 'upsert'), (payload = p), q);
  q.update = (p: any) => ((op = 'update'), (payload = p), q);
  q.delete = () => ((op = 'delete'), q);
  // Значение колонки; «таблица.колонка» читает вложенный объект (фильтр по связанной таблице)
  const val = (r: Row, c: string) => c.split('.').reduce((o: any, k) => (o == null ? undefined : o[k]), r);
  q.eq = (c: string, v: any) => (filters.push(r => val(r, c) === v), q);
  q.neq = (c: string, v: any) => (filters.push(r => val(r, c) !== v), q);
  q.gt = (c: string, v: any) => (filters.push(r => val(r, c) > v), q);
  q.gte = (c: string, v: any) => (filters.push(r => val(r, c) >= v), q);
  q.lt = (c: string, v: any) => (filters.push(r => val(r, c) < v), q);
  q.lte = (c: string, v: any) => (filters.push(r => val(r, c) <= v), q);
  q.is = (c: string, v: any) => (filters.push(r => (r[c] ?? null) === v), q);
  q.not = (c: string, op: string, v: any) => {
    if (op !== 'is' || v !== null) throw new Error('Unsupported fake not filter');
    filters.push(r => val(r, c) != null);
    return q;
  };
  q.in = (c: string, vs: any[]) => (filters.push(r => vs.includes(r[c])), q);
  q.ilike = (c: string, p: string) => {
    const needle = p.replace(/%/g, '').toLowerCase();
    filters.push(r => String(r[c] ?? '').toLowerCase().includes(needle));
    return q;
  };
  q.order = (c: string, o?: { ascending?: boolean }) => (orders.push({ c, asc: o?.ascending !== false }), q);
  q.limit = (n: number) => ((lim = n), q);
  q.range = (a: number, b: number) => ((from = a), (to = b), q);
  q.maybeSingle = () => ((single = true), q);
  q.single = q.maybeSingle;
  return q;
}

export const supabase: any = {
  from: query,
  rpc: (name: string, args?: any) => ({
    setHeader() { return this; },
    abortSignal() { return this; },
    then: (res: any, rej: any) => {
      fake.calls.push({ kind: 'rpc', name, args });
      // поиск игрока в кассе (0154): по умолчанию ищет по данным fake.db.players, как админ; тест может подставить свой ответ
      // список детей родителя (0215): по умолчанию строится из fake.db.player_guardians (вложенный players, как в прежних данных; решение о доступе принимает сервер, фильтра тут нет);
      // тест подставляет fake.rpc.my_children, чтобы проверить ответ сервера, ошибку или сбой сети
      const h = fake.rpc[name] ?? (name === 'payment_intake_branches' || name === 'cash_day_service' || name === 'parent_calendar' || name === 'parent_calendar_additions' || name === 'testing_history' ? () => []
        : name === 'club_event_current_club'
        ? () => fake.db.users?.find(u => u.id === fake.user?.id)?.club_id ?? (fake.db.clubs?.length === 1 ? fake.db.clubs[0].id : null)
        : name === 'club_currency'
        ? () => ({ currency: 'GEL', can_change: false }) // 0423: тест подставляет fake.rpc.club_currency
        : name === 'club_debt_start'
        ? () => ({ debt_start: '2026-09-01' }) // 0486: тест подставляет fake.rpc.club_debt_start
        : name === 'my_children'
        ? () => {
            if (!fake.user) return { error: { message: 'forbidden', code: '42501' } };
            return (fake.db.player_guardians ?? []).filter(g => g.user_id === fake.user!.id && g.players)
              .map(g => ({ player_id: g.players.id, full_name: g.players.full_name, group_id: g.players.group_id ?? null, group_name: g.players.groups?.name ?? null }));
          }
        : name === 'parent_match_totals'
        // серверный агрегат (0262): по умолчанию считает fake.db.match_players по детям пользователя; тест может подставить большие значения или ошибку
        ? () => {
            if (!fake.user) return { error: { message: 'forbidden', code: '42501' } };
            const ids = (fake.db.player_guardians ?? []).filter(g => g.user_id === fake.user!.id && g.players).map(g => g.players.id);
            return ids.map(pid => {
              const rows = (fake.db.match_players ?? []).filter(r => r.player_id === pid);
              return { player_id: pid, played: rows.filter(r => r.played).length, goals: rows.reduce((s, r) => s + (r.goals ?? 0), 0) };
            });
          }
        : name === 'my_link_requests'
        // свои запросы (0217): как сервер, всегда массив; таблица link_requests тестов задает и ошибки (errors/rejects), как прямой выбор
        ? () => {
            if (fake.rejects.link_requests) return Promise.reject(new Error(fake.rejects.link_requests));
            if (fake.errors.link_requests) return { error: { message: fake.errors.link_requests } };
            return (fake.db.link_requests ?? []).filter(r => r.user_id === fake.user?.id)
              .map(r => ({ id: r.id, status: r.status, player_id: r.player_id ?? null, full_name: r.players?.full_name ?? null, group_name: r.players?.groups?.name ?? null }));
          }
        : name === 'player_save_group_checked'
        ? () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.player_save_group_checked(p_id, p_club, p_row, p_profile, p_expected_group) in the schema cache' } })
        : name === 'remote_admin'
        ? () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.remote_admin without parameters in the schema cache' } }) // по умолчанию «0430 не применена»
        : name === 'service_waive_state'
        ? () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.service_waive_state(p_include_details, p_kind, p_session_ids) in the schema cache' } })
        : name === 'coach_today_club'
        ? () => ({ error: { code: 'PGRST202', message: 'coach_today_club is not in the schema cache' } }) // по умолчанию «0432 не применена»
        : name === 'coach_week'
        ? () => ({ error: { code: 'PGRST202', message: 'coach_week is not in the schema cache' } }) // по умолчанию «0448 не применена»
        : name === 'coach_today_schedule'
        ? () => ({ error: { code: 'PGRST202', message: 'coach_today_schedule is not in the schema cache' } })
        : name === 'trainer_options' || name === 'trainer_names'
        ? () => ({ error: { code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache` } }) // по умолчанию «0386 не применена»
        : name === 'player_photo_mask_get'
        ? () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.player_photo_mask_get(p) in the schema cache' } }) // по умолчанию «0449 не применена»
        : name === 'coach_history'
        ? () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.coach_history(p_month) in the schema cache' } }) // по умолчанию «0393 не применена»
        : name === 'group_roster_on_date'
        ? () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.group_roster_on_date(d, g) in the schema cache' } }) // по умолчанию «0253 не применена»: экран берет прежний выбор по текущей группе; тест подставляет fake.rpc.group_roster_on_date
        : name === 'training_absence_days' || name === 'group_absences_on_date' || name === 'missed_trainings_list' || name === 'child_quarter_summary' || name === 'quarter_notes_list'
        ? () => [] // как сервер (0390): предупреждений нет, строк нет
        : name === 'my_pending_consents'
        ? () => [] // как сервер (0217): нечего принимать — пустой список, не null
        : name === 'cash_find_players'
        ? (a: { q: string }) => (fake.db.players ?? []).filter(p => String(p.full_name).toLowerCase().includes(String(a.q).toLowerCase()))
            .map(p => ({ id: p.id, full_name: p.full_name, group_id: p.group_id ?? null, external_id: p.external_id ?? null, birth_date: p.birth_date ?? null, status: p.status ?? 'active', group_name: p.groups?.name ?? null }))
        : undefined);
      // ответ может быть обещанием: тест сам решает, когда база «ответит» (проверка повторного нажатия во время запроса)
      if (fake.hang) return new Promise(() => {}).then(res, rej);
      return Promise.resolve(h ? h(args) : null)
        .then((out: any) => (out && typeof out === 'object' && ('error' in out || 'data' in out) ? { data: out.data ?? null, error: out.error ?? null } : { data: out, error: null }))
        .then(res, rej);
    },
  }),
  auth: {
    getUser: async () => ({ data: { user: fake.user } }),
    getSession: async () => ({ data: { session: fake.user ? { access_token: 'test-token', user: fake.user } : null } }),
    signOut: async () => {
      fake.calls.push({ kind: 'rpc', name: 'auth.signOut' });
      return { error: null };
    },
    verifyOtp: async (a: any) => {
      fake.calls.push({ kind: 'rpc', name: 'auth.verifyOtp', args: a });
      return { error: null };
    },
  },
};
