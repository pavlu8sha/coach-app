import type { Tariff } from './publicCamp';

export function guestForm(sl: string, tariffs: Tariff[]) {
  const en = new URLSearchParams(location.search).get('lang') === 'en';
  const t = (ru: string, english: string) => en ? english : ru;
  const box = document.createElement('section');
  box.className = 'card guest';
  box.lang = en ? 'en' : 'ru';
  const form = document.createElement('form');
  form.autocomplete = 'off';
  function line(tag: string, text: string) {
    const node = document.createElement(tag);
    node.textContent = text;
    form.append(node);
    return node;
  }
  const step = (n: number) => {
    const badge = line('div', t(`Шаг ${n} из 2`, `Step ${n} of 2`));
    badge.className = 'guest-step';
    badge.dataset.step = String(n);
  };
  step(1);
  line('h2', t('Гостевая заявка', 'Guest application'));
  line('p', t('Для детей вне клуба. Заявка не бронирует место, не создаёт профиль игрока и не открывает документы. Для передачи администратору понадобится Telegram.',
    'For children outside the club. Applying reserves no seat, creates no player profile and gives no document access. Confirm in Telegram to send it for review.'));
  function field(title: string, type: string, max = 80) {
    const input = document.createElement('input');
    input.type = type;
    input.required = true;
    input.maxLength = max;
    if (type === 'text') input.minLength = 2;
    const label = line('label', title);
    if (type === 'checkbox') label.prepend(input);
    else label.append(input);
    return input;
  }
  line('h3', t('Участник', 'Participant'));
  const child = field(t('Имя и фамилия ребёнка', 'Child’s full name'), 'text');
  const birth = field(t('Дата рождения', 'Date of birth'), 'date');
  birth.min = '2000-01-01';
  birth.max = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tbilisi' });
  const tariff = document.createElement('select');
  for (const item of tariffs) {
    if (item.guest_tariff) tariff.add(new Option(`${item.name} · ${item.price} ₾`, item.guest_tariff));
  }
  line('label', t('Тариф', 'Rate')).append(tariff);
  line('h3', t('Связь с родителем', 'Parent contact'));
  const parent = field(t('Имя родителя', 'Parent’s name'), 'text');
  const phone = field(t('Телефон', 'Phone'), 'tel', 30);
  const consent = field(t('Я законный представитель ребёнка и согласен на обработку наших данных клубом для рассмотрения заявки и связи со мной.',
    'I am the child’s legal guardian and consent to the club processing our data to review this application and contact me.'), 'checkbox');
  const error = line('p', '');
  error.setAttribute('role', 'alert');
  const send = document.createElement('button');
  send.className = 'btn';
  const title = t('Получить код для Telegram', 'Get Telegram code');
  send.textContent = title;
  form.append(send);
  box.append(form);
  let code = '';
  form.oninput = () => { code = ''; };
  form.onsubmit = async event => {
    event.preventDefault();
    if (send.disabled || !form.reportValidity()) return;
    const controls = [child, birth, parent, phone, tariff, consent, send];
    controls.forEach(x => x.disabled = true);
    send.textContent = t('Отправляем…', 'Sending…');
    error.textContent = '';
    try {
      code ||= crypto.randomUUID();
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/rest/v1/rpc/camp_guest_submit`, {
        method: 'POST', credentials: 'omit', cache: 'no-store',
        headers: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sl, child: child.value.trim(), birth: birth.value, parent: parent.value.trim(),
          phone: phone.value.trim(), tid: tariff.value, consent: consent.checked, code }),
      });
      if (!response.ok || await response.json() !== true) throw new Error();
      form.onsubmit = e => e.preventDefault();
      form.replaceChildren();
      step(2);
      line('h2', t('Подтвердите заявку в Telegram', 'Confirm in Telegram')).tabIndex = -1;
      line('p', t('Остался один шаг до отправки администратору. Код действует 30 минут. Никому его не передавайте.',
        'One step left before review. Your private code is valid for 30 minutes. Do not share it.'));
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'btn';
      copy.textContent = t('Скопировать личный код', 'Copy private code');
      const status = line('p', '');
      status.setAttribute('role', 'status');
      form.insertBefore(copy, status);
      const fallback = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = t('Показать код', 'Show code');
      const receipt = document.createElement('input');
      receipt.setAttribute('aria-label', t('Личный код', 'Private code'));
      receipt.readOnly = true;
      receipt.value = code;
      receipt.onclick = () => receipt.select();
      fallback.append(summary, receipt);
      form.append(fallback);
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(code);
          status.textContent = '';
          fallback.open = false;
          copy.textContent = t('✓ Код скопирован', '✓ Code copied');
          copy.classList.add('copied');
        } catch {
          fallback.open = true;
          receipt.focus();
          receipt.select();
          status.textContent = t('Скопируйте выделенный код вручную.', 'Copy the selected code manually.');
        }
      };
      line('p', t('Откройте Telegram, вставьте код в «Гостевые заявки» и нажмите «Передать на рассмотрение».',
        'Open Telegram, paste the code into Guest applications and tap Send for review.'));
      const link = document.createElement('a');
      link.className = 'btn telegram';
      link.href = 'https://t.me/kicksapp?startapp=guest_apply';
      link.textContent = t('Открыть Telegram →', 'Open Telegram →');
      form.append(link);
      line('small', t('Если раздел не открылся, найдите его в «О клубе» или «Профиль».',
        'If needed, find this section under About or Profile.'));
      form.querySelector('h2')?.focus();
      box.scrollIntoView?.({ block: 'start' });
    } catch {
      controls.forEach(x => x.disabled = false);
      send.textContent = title;
      error.textContent = t('Не удалось получить код. Проверьте данные, наличие мест и соединение, затем повторите.',
        'Could not get a code. Check the details, availability and connection, then retry.');
    }
  };
  return box;
}
