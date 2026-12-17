import type { Tariff } from './publicCamp';

export function guestForm(sl: string, tariffs: Tariff[], telegram: string) {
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
  const child = field(t('Имя и фамилия ребёнка', 'Child’s full name'), 'text');
  const birth = field(t('Дата рождения', 'Date of birth'), 'date');
  birth.min = '2000-01-01';
  birth.max = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tbilisi' });
  const parent = field(t('Имя родителя', 'Parent’s name'), 'text');
  const phone = field(t('Телефон', 'Phone'), 'tel', 30);
  const tariff = document.createElement('select');
  for (const item of tariffs) {
    if (item.guest_tariff) tariff.add(new Option(`${item.name} · ${item.price} ₾`, item.guest_tariff));
  }
  line('label', t('Тариф', 'Rate')).append(tariff);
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
      form.replaceChildren();
      line('h2', t('Подтвердите заявку в Telegram', 'Confirm in Telegram'));
      line('p', t('Скопируйте личный код. В течение 30 минут откройте «О клубе» или «Профиль» → «Гостевые заявки» и вставьте код. Никому его не передавайте.',
        'Copy your private code. Within 30 minutes open About or Profile → Guest applications and paste it. Do not share it.'));
      const receipt = field(t('Личный код', 'Private code'), 'text');
      receipt.readOnly = true;
      receipt.value = code;
      receipt.onclick = () => receipt.select();
      const link = document.createElement('a');
      link.className = 'btn';
      link.href = telegram;
      link.textContent = t('Открыть Telegram', 'Open Telegram');
      form.append(link);
      receipt.focus();
      receipt.select();
    } catch {
      controls.forEach(x => x.disabled = false);
      send.textContent = title;
      error.textContent = t('Не удалось получить код. Проверьте данные, наличие мест и соединение, затем повторите.',
        'Could not get a code. Check the details, availability and connection, then retry.');
    }
  };
  return box;
}
