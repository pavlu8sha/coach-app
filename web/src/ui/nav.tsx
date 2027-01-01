// Нативные кнопки Telegram с запасным вариантом вне Telegram.
import { useEffect, useRef } from 'react';
import { inTelegram, tgApp } from '../lib/telegram';

/** Цвета главной кнопки: клубные (--ks-fill), чтобы кнопка Telegram не выбивалась из приложения. На старом клиенте или при сбое молча остается как есть. */
function paintMainButton(b: { setParams?: (p: { color?: string; text_color?: string }) => void }, club: boolean): void {
  try {
    if (!b.setParams) return;
    if (club) {
      const cs = getComputedStyle(document.documentElement);
      const color = cs.getPropertyValue('--ks-fill').trim();
      const text_color = cs.getPropertyValue('--ks-on-fill').trim();
      if (color && text_color) b.setParams({ color, text_color });
      return;
    }
    const p = tgApp()?.themeParams;
    if (p?.button_color && p.button_text_color) b.setParams({ color: p.button_color, text_color: p.button_text_color });
  } catch {
    /* оформление необязательно */
  }
}
import { backStack } from '../nav/backStack';
import { dirtyGuard } from '../nav/dirtyGuard';
import { BackButton } from './components';
import { useThemeVersion } from './telegram-theme';

/** «Назад»: оболочка над общим стеком (nav/backStack). Обработчик попадает в единый стек: его вызывают нативная кнопка Telegram,
 *  системная «Назад» браузера/PWA и кнопка на экране. В Telegram своей кнопки на экране нет, в браузере она рисуется здесь. */
export function BackNav({ onBack, managed, localConfirmation = false, hideFallback = false }: { onBack: () => void; managed?: boolean; /** Only when the callback owns its own confirmation and preserves other mounted drafts. */ localConfirmation?: boolean; /** The enclosing modal already has a visible cancel action. */ hideFallback?: boolean }) {
  const native = inTelegram() && Boolean(tgApp()?.BackButton);
  const cb = useRef(onBack);
  cb.current = onBack;
  // managed: экран открыт через стек навигации, его «Назад» уже зарегистрирован слоем (NavRoot): второй обработчик не нужен
  // localConfirmation is opt-in for internal navigation which preserves other mounted drafts.
  // Standard close/reload protection stays active; the caller handles confirmation of its own draft.
  useEffect(() => (managed ? undefined : backStack().register(() => {
    if (localConfirmation) cb.current();
    else dirtyGuard.leave(() => cb.current());
  })), [managed, localConfirmation]);
  return native || hideFallback ? null : <BackButton onClick={() => localConfirmation ? onBack() : dirtyGuard.leave(onBack)} />;
}

// Сколько экранов сейчас держат главную кнопку и таймер отложенного возврата цветов Telegram.
// Цвета возвращаются не сразу: Telegram прячет кнопку анимацией, и мгновенная смена цвета показывала на секунду «старую» голубую кнопку.
let mainActive = 0;
let restoreTimer: ReturnType<typeof setTimeout> | undefined;
const RESTORE_DELAY_MS = 600;

/** Главная кнопка Telegram для единственного главного действия экрана. Возвращает true, если кнопка Telegram доступна;
 *  иначе экран должен показать обычную кнопку. */
export function useMainButton(o: { text: string; visible: boolean; enabled: boolean; loading?: boolean; clickScope?: object; onClick: () => void }): boolean {
  const native = inTelegram() && Boolean(tgApp()?.MainButton);
  const click = useRef(o.onClick);
  click.current = o.onClick;
  const scope = useRef(o.clickScope);
  scope.current = o.clickScope;
  useEffect(() => {
    const b = tgApp()?.MainButton;
    if (!native || !b || !o.visible) return;
    let live = true;
    const handler = () => { if (live && scope.current === o.clickScope) click.current(); };
    b.onClick(handler);
    return () => { live = false; b.offClick(handler); };
  }, [native, o.visible, o.text, o.clickScope]);
  // Scope changes replace only the callback; they must not hide/show the button.
  useEffect(() => {
    const b = tgApp()?.MainButton;
    if (!native || !b || !o.visible) return;
    mainActive += 1;
    clearTimeout(restoreTimer);
    b.setText(o.text);
    paintMainButton(b, true);
    b.show();
    return () => {
      b.hideProgress();
      b.hide();
      mainActive -= 1;
      // вернуть цвета Telegram, чтобы другие экраны не остались перекрашенными, но только когда кнопка уже скрыта и ее никто не занял
      clearTimeout(restoreTimer);
      restoreTimer = setTimeout(() => { if (mainActive === 0) paintMainButton(b, false); }, RESTORE_DELAY_MS);
    };
  }, [native, o.visible, o.text]);
  // Цвет клуба или тема сменились, пока кнопка на экране (цвет приходит с сервера после первого кадра)
  const theme = useThemeVersion();
  const paintedTheme = useRef(theme);
  useEffect(() => {
    const b = tgApp()?.MainButton;
    if (paintedTheme.current === theme) return;
    paintedTheme.current = theme;
    if (native && b && o.visible) paintMainButton(b, true);
  }, [theme, native, o.visible]);
  useEffect(() => {
    const b = tgApp()?.MainButton;
    if (!native || !b || !o.visible) return;
    if (o.enabled && !o.loading) b.enable();
    else b.disable();
    if (o.loading) b.showProgress(false);
    else b.hideProgress();
  }, [native, o.visible, o.enabled, o.loading, o.clickScope]);
  return native;
}
