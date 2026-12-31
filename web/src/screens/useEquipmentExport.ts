import { useEffect, useMemo, useRef, useState } from 'react';
import { today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { CSV_BOM, csvFileName, equipmentCsv, notOrderedCsv, notOrderedFileName, notOrderedPlayers, type RosterPlayer } from '../lib/equipmentExport';
import { initData } from '../lib/telegram';
import { isCancelled } from '../lib/equipment';
import { tr } from '../i18n';
import { Order, ORDER_COLS, errText } from './equipmentOrder';

interface ExportOptions {
  reload: number;
  fOrd: string;
  fKit: string;
  q: string;
  fGroup: string;
  setError: (message: string) => void;
  matches: (order: Order) => boolean;
  compareGroups: (a: string, b: string) => number;
  lineOk: (order: { equipment_issues?: { kit: string }[] }, kit: string) => boolean;
}

export function useEquipmentExport({ reload, fOrd, fKit, q, fGroup, setError, matches, lineOk, compareGroups }: ExportOptions) {
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Выгрузка в CSV (docs/acceptance/eq-export-csv-2026-11-09.md): все заказы клуба (экран держит только последние 500)
  // с теми же фильтрами, что на экране; файл и копирование (в Mini App скачивание может быть закрыто).
  // Загруженные заказы запоминаются до следующего обновления списка: повторное нажатие не ждет сети
  // (копирование в буфер сразу после долгого запроса некоторые браузеры отклоняют, тогда хватит нажать еще раз).
  const [exporting, setExporting] = useState(false);
  // Режим «Не заказан» (docs/acceptance/eq-not-ordered-filter-2026-11-13.md): от активных игроков, заказы берем все, не 500 экрана.
  const notMode = fOrd === 'no' && !!fKit;
  const [roster, setRoster] = useState<RosterPlayer[] | null>(null);
  const [rosterOrders, setRosterOrders] = useState<Order[] | null>(null);
  useEffect(() => {
    if (!notMode) return;
    let alive = true;
    void (async () => {
      setRoster(null); setRosterOrders(null);
      const ps: RosterPlayer[] = [];
      for (let from = 0; ; from += 1000) {
        const r = await supabase.from('players').select('id, full_name, status, groups(name)').eq('status', 'active').order('full_name').order('id').range(from, from + 999);
        if (r.error) { if (alive) setError(errText(r.error.message)); return; }
        const page = (r.data ?? []) as unknown as RosterPlayer[];
        ps.push(...page);
        if (page.length < 1000) break;
      }
      const all = await loadAll();
      if (!alive || !all) return;
      setRoster(ps); setRosterOrders(all);
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notMode, reload]);
  const notOrdered = useMemo(() => (notMode && roster && rosterOrders ? notOrderedPlayers(roster, rosterOrders, fKit, q, fGroup) : null), [notMode, roster, rosterOrders, fKit, q, fGroup]);
  const allOrders = useRef<Order[] | null>(null);
  useEffect(() => { allOrders.current = null; }, [reload]);
  const loadAll = async (): Promise<Order[] | null> => {
    if (allOrders.current) return allOrders.current;
    const rows: Order[] = [];
    for (let from = 0; ; from += 1000) {
      const r = await supabase
        .from('equipment_orders')
        .select(`${ORDER_COLS}, players(full_name, groups(name))`)
        .order('ordered_on', { ascending: false, nullsFirst: false })
        .order('id') // устойчивый порядок между страницами
        .range(from, from + 999);
      if (r.error) { setExportMsg({ ok: false, text: errText(r.error.message) }); return null; }
      const page = (r.data ?? []) as unknown as Order[];
      rows.push(...page.map(o => ({ ...o, total: Number(o.total), paid: Number(o.paid) })));
      if (page.length < 1000) break;
    }
    return (allOrders.current = rows);
  };
  const exportCsv = async (kind: 'file' | 'copy') => {
    setExporting(true);
    setExportMsg(null);
    try {
      const all = await loadAll();
      if (!all) return;
      if (notMode && !notOrdered) return setExportMsg({ ok: false, text: tr('Список игроков еще загружается: нажмите еще раз через секунду.') });
      const csv = notMode ? notOrderedCsv(notOrdered ?? [], compareGroups) : equipmentCsv(all.filter(o => !isCancelled(o) && matches(o)), fKit, lineOk); // отмененные в выгрузку не попадают
      const fileName = notMode ? notOrderedFileName(today()) : csvFileName(today());
      if (!csv) return setExportMsg({ ok: false, text: notMode ? tr('Нет игроков по выбранным фильтрам.') : tr('Нет заказов по выбранным фильтрам.') });
      if (kind === 'copy') {
        try {
          await navigator.clipboard.writeText(csv.replace(CSV_BOM, ''));
          setExportMsg({ ok: true, text: tr('Список скопирован.') });
        } catch {
          setExportMsg({ ok: false, text: tr('Не удалось скопировать список. Нажмите «Скопировать» еще раз.') });
        }
        return;
      }
      if (initData()) {
        // В Mini App переход по blob-ссылке уводит окно со страницы приложения (и ломает «Назад»): отдаем файл через системное меню «Поделиться».
        const file = new File([csv], fileName, { type: 'text/csv' });
        if (typeof navigator.canShare !== 'function' || typeof navigator.share !== 'function' || !navigator.canShare({ files: [file] })) {
          return setExportMsg({ ok: false, text: tr('В Telegram файл скачать нельзя: нажмите «Скопировать» и вставьте список в таблицу или откройте приложение в браузере.') });
        }
        try {
          await navigator.share({ files: [file] });
          setExportMsg({ ok: true, text: tr('Файл передан в меню «Поделиться».') });
        } catch (e) {
          if ((e as { name?: string }).name !== 'AbortError') setExportMsg({ ok: false, text: tr('Не удалось открыть меню «Поделиться»: нажмите «Скачать CSV» еще раз или «Скопировать».') });
        }
        return;
      }
      try {
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        setExportMsg({ ok: true, text: tr('Файл сохранен. Если не открылся, нажмите «Скопировать».') });
      } catch {
        setExportMsg({ ok: false, text: tr('Не удалось сохранить файл: нажмите «Скопировать».') });
      }
    } catch {
      setExportMsg({ ok: false, text: tr('Не удалось загрузить заказы для выгрузки.') });
    } finally {
      setExporting(false);
    }
  };
  return { exporting, exportCsv, exportMsg, notMode, notOrdered };
}
