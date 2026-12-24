import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
// Explicitly separate entry, output and env directory: normal Vite config and
// index.html are unchanged. No production public images or service worker.
export default defineConfig({
  root: path('./demo/'), envDir: path('./demo/'), publicDir: false, base: './',
  plugins: [{
    name: 'demo-no-real-services', enforce: 'pre',
    generateBundle() {
      for (const id of this.getModuleIds()) {
        if (/\/src\/lib\/(supabase|clubInfo|photos|consent|cutoutMask)\.tsx?$|\/src\/(App|main)\.tsx$|\/src\/i18n\/ka\.ts$/.test(id)) {
          this.error('Production module must not enter demo build: ' + id);
        }
      }
    },
    transform(code, id) {
      // Exact build-only restrictions; fail if upstream changes the named
      // entry point so an unsupported demo control cannot silently reappear.
      const patch = (before:string, after:string) => {
        if(!code.includes(before)) this.error('Demo upstream entry changed: ' + id);
        code=code.replace(before,after);
      };
      const unavailable = "{tr('Недоступно в демо')}";
      const afterLabel = (label:string) => "{tr('"+label+"')} · "+unavailable;
      const screen = id.match(/\/src\/screens\/([^/]+)\.tsx$/)?.[1];
      // Upstream moved the month formatter to lib/monthFormat in #1548.
      // Apply demo-only localization to its new exact module, never edit prod.
      if (id.endsWith('/src/lib/monthFormat.ts')) {
        patch(".toLocaleDateString('ru', { month: 'long', year: 'numeric' })",".toLocaleDateString(locale(), { month: 'long', year: 'numeric' })");
        return "import { locale } from '../i18n';\n"+code;
      }
      if(screen==='MonthPayments') {
        patch("onClick={onOpen}>{open ? tr('Свернуть') : tr('Внести платеж')}",'disabled aria-disabled="true">'+afterLabel('Внести платеж'));
        patch("disabled={busy} onClick={() => void discount()}>{tr('Закрыть без оплаты')}",'disabled aria-disabled="true">'+afterLabel('Закрыть без оплаты'));
        return code;
      }
      if(screen==='Players'){
        patch("onClick={() => nav.push('edit')}>{tr('+ Добавить')}",'disabled aria-disabled="true">'+afterLabel('+ Добавить'));
        patch("onClick={() => nav.push('import')}>{tr('Загрузить из таблицы')}",'disabled aria-disabled="true">'+afterLabel('Загрузить из таблицы'));
        return code;
      }
      if(screen==='Home'){
        patch("onClick={() => nav.push('hm.link')}>",'disabled aria-disabled="true">');
        patch("{tr('+ Добавить еще одного ребенка')}",afterLabel('+ Добавить еще одного ребенка'));
        patch("title={tr('Сборы')} sub={[tr('Лагеря и сборы клуба')]} onClick={() => nav.push('hm.camps')}","title={tr('Сборы')} sub={[tr('Недоступно в демо')]}");
        patch("title={tr('Мероприятия')} sub={[tr('Праздники, занятия и выезды клуба')]} onClick={() => nav.push('hm.events')}","title={tr('Мероприятия')} sub={[tr('Недоступно в демо')]}");
        return code;
      }
      if(screen==='Sessions'){
        patch("aria-pressed={all} onClick={() => changeAll(!all)}>",'disabled aria-disabled="true">');
        patch("{all ? tr('Только группы по расписанию') : tr('Другая группа (доп. или перенос)…')}",afterLabel('Другая группа (доп. или перенос)…'));
        return code;
      }
      if(screen==='PlayerCard'){
        patch("onClick={onEdit}>{tr('Изменить данные')}",'disabled aria-disabled="true">'+afterLabel('Изменить данные'));
        return code;
      }
      if(screen==='MyKids'){
        for (const [fn,label] of [['unlinkChild(k.id)','Отвязать аккаунт ребенка'],['makeCode(k.id)','Код для ребенка'],['askRevoke(k)','Отозвать согласие']]) {
          patch("disabled={busy} onClick={() => void "+fn+"}>{tr('"+label+"')}",'disabled aria-disabled="true">'+afterLabel(label));
        }
        return code;
      }
      if (id.endsWith('/src/i18n/index.ts')) {
        // Demo presents only RU/EN; do not bundle the newly added KA dictionary.
        // Unsupported query/storage/device values fall back to an available language.
        patch("import { KA } from './ka';","");
        patch("x === 'ru' || x === 'en' || x === 'ka'","x === 'ru' || x === 'en'");
        patch("return code.startsWith('ka') ? 'ka' : 'en';","return 'en';");
        patch("window.localStorage.setItem(KEY, l);","window.localStorage.setItem(KEY, l === 'en' ? 'en' : 'ru');");
        patch("forced = l;","forced = isLang(l) ? l : null;");
        patch("l === 'en' ? EN[ru] ?? ru : l === 'ka' ? KA[ru] ?? EN[ru] ?? ru : ru","l === 'en' ? EN[ru] ?? ru : ru");
        patch("  if (l === 'ka' && ka) return ka;","");
        return code;
      }
      if (id.endsWith('/src/i18n/en.ts')) {
        // Retain the generic UI dictionary but omit real-club-specific copy.
        code=code.split('\n').filter(line => !/kickstart|coach_siordia|kaira|surami|fc_kickstart/i.test(line)).join('\n');
        // tr() dictionary is an object literal; prepend two demo-only labels.
        patch("  'Повторить загрузку реквизитов':", "  'Недоступно в демо': 'Unavailable in demo',\n  'Повторить загрузку реквизитов':");
        return code;
      }
    },
  }, react()],
  resolve: { alias: [
    { find: /^\.\/PaymentInfo$/, replacement: path('./demo/UnavailablePaymentInfo.tsx') },
    { find: /^\.\/GuestVisits$/, replacement: path('./demo/UnavailableGuestVisits.tsx') },
    { find: /^\.\/DayChange$/, replacement: path('./demo/UnavailableDayChange.tsx') },
    { find: /^(\.|\.\.)\/(lib\/)?supabase$/, replacement: path('./demo/adapter.ts') },
    { find: /^(\.|\.\.)\/(lib\/)?clubInfo$/, replacement: path('./demo/neutralInfo.ts') },
    { find: /^(\.|\.\.)\/(lib\/)?photos$/, replacement: path('./demo/neutralPhotos.tsx') },
    { find: /^(\.|\.\.)\/(lib\/)?consent$/, replacement: path('./demo/neutralConsent.ts') },
    { find: /^(\.|\.\.)\/(lib\/)?cutoutMask$/, replacement: path('./demo/disabledCutout.ts') },
  ] },
  build: { outDir: path('./dist-demo/'), emptyOutDir: true },
  assetsInclude: ['**/*.onnx'], worker: { format: 'es' },
});
