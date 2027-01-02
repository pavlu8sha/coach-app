// Предупреждение о несохраненных изменениях. Форма сообщает «есть правки» через useDirtyGuard; любой уход
// (кнопка «Назад», системная «Назад», нативная кнопка Telegram, смена вкладки) сначала спрашивает подтверждение.
// Закрытие вкладки и обновление: beforeunload в браузере и enableClosingConfirmation в Telegram (где платформа это позволяет).
// Сами правки нигде не сохраняются: черновики на диск не пишем.
import { useCallback, useEffect, useRef, useState } from 'react';
import { inTelegram, tgApp } from '../lib/telegram';

type DirtyKind = 'ordinary' | 'attendance-draft';
type Asker = (kind?: DirtyKind) => Promise<boolean>;

class DirtyGuard {
  private dirty = new Map<symbol, DirtyKind>();
  private asker: Asker | null = null;
  private pending: Promise<boolean> | null = null;
  private unloadOn = false;

  setAsker(a: Asker | null) {
    this.asker = a;
  }
  set(token: symbol, on: boolean, kind: DirtyKind = 'ordinary') {
    if (on) this.dirty.set(token, kind);
    else this.dirty.delete(token);
    this.syncPlatform();
  }
  isDirty = (): boolean => this.dirty.size > 0;

  /** true — можно уходить (правок нет или пользователь подтвердил). Параллельные вопросы сливаются в один. */
  confirmLeave = (): Promise<boolean> => {
    if (!this.isDirty()) return Promise.resolve(true);
    if (this.pending) return this.pending;
    // If several mounted forms are dirty, the attendance wording must win:
    // the server may have accepted an issued batch even if local state is lost.
    const attendance = [...this.dirty.values()].includes('attendance-draft');
    const ask = this.asker ? (attendance ? this.asker('attendance-draft') : this.asker()) : Promise.resolve(true);
    this.pending = ask.then(
      ok => { this.pending = null; return ok; },
      () => { this.pending = null; return false; },
    );
    return this.pending;
  };

  /** Выполнить уход, если правок нет или пользователь подтвердил. */
  leave = (go: () => void): void => {
    if (!this.isDirty()) return go();
    void this.confirmLeave().then(ok => { if (ok) go(); });
  };

  private onUnload = (e: BeforeUnloadEvent) => {
    if (!this.isDirty()) return;
    e.preventDefault();
    e.returnValue = ''; // браузер покажет свой стандартный диалог
  };
  private syncPlatform() {
    const on = this.isDirty();
    if (on !== this.unloadOn) {
      this.unloadOn = on;
      if (on) window.addEventListener('beforeunload', this.onUnload);
      else window.removeEventListener('beforeunload', this.onUnload);
      // Telegram не дает перехватить закрытие или перезагрузку, только включить стандартное подтверждение (где клиент его поддерживает)
      const app = tgApp();
      if (inTelegram() && app) {
        if (on) app.enableClosingConfirmation?.();
        else app.disableClosingConfirmation?.();
      }
    }
  }
  /** Для тестов. */
  reset() {
    this.dirty.clear();
    this.pending = null;
    this.asker = null;
    this.syncPlatform();
  }
}

export const dirtyGuard = new DirtyGuard();

/**
 * Для форм, где «исходное» значение появляется после загрузки или меняется после сохранения на месте:
 * правки считаются от первого готового состояния; markClean() после сохранения принимает текущее состояние за исходное.
 */
export function useDirtySignature(signature: string, ready = true): () => void {
  const base = useRef<string | null>(null);
  const latest = useRef(signature);
  latest.current = signature;
  const [, force] = useState(0);
  if (ready && base.current === null) base.current = signature;
  useDirtyGuard(ready && base.current !== null && signature !== base.current);
  return useCallback(() => {
    base.current = latest.current;
    force(n => n + 1);
  }, []);
}

/** Форма сообщает, что в ней есть несохраненные правки. При размонтировании (сохранение, уход) отметка снимается. */
export function useDirtyGuard(dirty: boolean, kind: DirtyKind = 'ordinary'): void {
  const token = useRef<symbol>(Symbol('dirty'));
  useEffect(() => { dirtyGuard.set(token.current, dirty, kind); }, [dirty, kind]);
  useEffect(() => {
    const t = token.current;
    return () => dirtyGuard.set(t, false);
  }, []);
}
