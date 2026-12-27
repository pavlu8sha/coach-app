import { intlZone } from './clubTime';
import { useEffect, useState } from 'react';
import { PAYMENT_DETAILS, PAYMENT_INFO_UPDATED, PAYMENT_RULES } from './clubInfo';
import { supabase } from './supabase';
import { locale } from '../i18n';

// Реквизиты и правила оплаты (#239, миграция 0099): значения хранятся в таблице payment_info, правит администратор.
// Начальные значения доступны администратору при отсутствии записи или явном сбросе.

export interface PayDetail { label: string; value: string }
export interface PayRule { title: string; items: string[] }
export interface PaymentInfoData { details: PayDetail[]; rules: PayRule[]; updatedAt: string }

// Названия реквизитов фиксированы; копируются IBAN и имя получателя.
export const DETAIL_LABELS = PAYMENT_DETAILS.map(d => d.label);
export const COPY_LABELS = new Set(PAYMENT_DETAILS.filter(d => d.copy).map(d => d.label));

export const FALLBACK_PAYMENT_INFO: PaymentInfoData = {
  details: PAYMENT_DETAILS.map(({ label, value }) => ({ label, value })),
  rules: PAYMENT_RULES.map(r => ({ title: r.title, items: [...r.items] })),
  updatedAt: PAYMENT_INFO_UPDATED,
};

/** Пустая форма для клуба без реквизитов (#1236 Т1): названия полей те же, значений Kickstart нет. */
export const BLANK_PAYMENT_INFO: PaymentInfoData = {
  details: PAYMENT_DETAILS.map(({ label }) => ({ label, value: '' })),
  rules: [{ title: '', items: [] }],
  updatedAt: PAYMENT_INFO_UPDATED,
};

const isStr = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';

/** Проверяет строку из базы; при любой неполадке возвращает null. */
export function parsePaymentInfo(row: { details?: unknown; rules?: unknown; updated_at?: unknown } | null | undefined): PaymentInfoData | null {
  if (!row || !Array.isArray(row.details) || !Array.isArray(row.rules)) return null;
  const details = row.details as { label?: unknown; value?: unknown }[];
  if (details.length !== DETAIL_LABELS.length || details.some((d, i) => !d || d.label !== DETAIL_LABELS[i] || !isStr(d.value))) return null;
  const rules = row.rules as { title?: unknown; items?: unknown }[];
  if (rules.length === 0 || rules.some(r => !r || !isStr(r.title) || !Array.isArray(r.items) || r.items.length === 0 || r.items.some(t => !isStr(t)))) return null;
  return {
    details: details.map(d => ({ label: d.label as string, value: d.value as string })),
    rules: rules.map(r => ({ title: r.title as string, items: [...(r.items as string[])] })),
    updatedAt: typeof row.updated_at === 'string' && row.updated_at ? row.updated_at : PAYMENT_INFO_UPDATED,
  };
}

/** Дата обновления для подписи: «2 ноября 2026» (время Тбилиси). */
export const updatedLabel = (stamp: string) => {
  const d = stamp.length > 10 ? new Date(stamp) : new Date(`${stamp}T12:00:00`);
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: intlZone() });
};

type PaymentState =
  | { status: 'loading' | 'empty' | 'error' | 'invalid' }
  | { status: 'ready'; info: PaymentInfoData };

async function readPaymentInfo(): Promise<PaymentState> {
  try {
    const { data, error } = await supabase.from('payment_info').select('details, rules, updated_at').limit(2);
    if (error || !Array.isArray(data)) return { status: 'error' };
    if (data.length === 0) return { status: 'empty' };
    const info = data.length === 1 ? parsePaymentInfo(data[0]) : null;
    return info ? { status: 'ready', info } : { status: 'invalid' };
  } catch {
    return { status: 'error' };
  }
}

export function usePaymentInfo() {
  const [state, setState] = useState<PaymentState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    void readPaymentInfo().then(next => { if (alive) setState(next); });
    return () => { alive = false; };
  }, [attempt]);
  const retry = () => {
    setState({ status: 'loading' });
    setAttempt(n => n + 1);
  };
  return { ...state, retry };
}
