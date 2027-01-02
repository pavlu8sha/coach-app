import { useEffect } from 'react';
import { useConfirm } from '../ui/ConfirmSheet';
import { dirtyGuard } from './dirtyGuard';
import { tr } from '../i18n';

/** Подключает окно «Уйти без сохранения?» к общему предупреждению. Монтируется один раз у корня приложения. */
export default function DirtyGuardHost() {
  const { ask, dialog } = useConfirm();
  useEffect(() => {
    dirtyGuard.setAsker(kind => kind === 'attendance-draft'
      ? ask({ title: tr('Уйти?'), note: tr('При уходе локальный ввод будет потерян. Если отметки уже отправлены, после возврата проверьте, сохранились ли они.'), confirmLabel: tr('Уйти'), danger: true })
      : ask({ title: tr('Уйти без сохранения?'), note: tr('Введенные изменения не сохранятся.'), confirmLabel: tr('Уйти'), danger: true }));
    return () => dirtyGuard.setAsker(null);
  }, [ask]);
  return dialog;
}
