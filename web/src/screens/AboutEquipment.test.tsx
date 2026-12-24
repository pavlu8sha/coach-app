// @ts-expect-error в проекте нет типов node; vitest читает файл напрямую (CSS через ?raw в тестах пустой)
import { readFileSync } from 'node:fs';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import About from './About';
import { fake } from '../test/fakeSupabase';
import { PRODUCTS } from '../lib/clubInfo';
import { PHOTO_SLOTS } from '../lib/photos';
import { setCurrency } from '../lib/currency';

const imgs = import.meta.glob('../../public/img/*.jpg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const kitCss: string = readFileSync('src/ui/kit.css', 'utf8');

// Условия приемки: docs/EQUIPMENT_CATALOG_ACCEPTANCE.md (каталог FC_Kickstart_Uniform.pdf)
const openEquipment = async () => {
  fake.db.equipment_catalog = PRODUCTS.map(p => ({kit:p.name, price:p.price+1, valid_from:'2025-01-01'}));
  fake.rpc.eq_kit_sizes = () => PRODUCTS.flatMap(p => p.sizes.split(' / ').map((size,sort) => ({kit:p.name,size,sort})));
  render(<About role="parent" onChangeRole={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: /^Экипировка/ }));
  await screen.findByRole('button', { name: /Тренировочный комплект/ });
};
const openProduct = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('экипировка по каталогу KAIRA', () => {
  it('плитка «Экипировка» в «О клубе» с шаблонной картинкой (градиент и футболка), без фото (правка 24.11)', () => {
    // jsdom не разбирает background с градиентом, поэтому проверяем описание плиток в исходнике
    const src: string = readFileSync('src/screens/About.tsx', 'utf8');
    expect(src).toMatch(/id: 'equipment', title: tr\('Экипировка'\), sub: tr\('Каталог с фото'\) \}/);
  });

  it('п.1–2: пять карточек живого каталога с фото и актуальными ценами', async () => {
    await openEquipment();
    const rows = screen.getAllByRole('button').filter(b => b.classList.contains('ks-prod'));
    expect(rows).toHaveLength(PRODUCTS.length);
    for (const product of PRODUCTS) {
      const row = rows.find(r => r.textContent?.includes(product.name));
      expect(row).toHaveTextContent(`${product.price+1} GEL`);
      expect(row?.querySelector('img')).toHaveAttribute('src', `/img/${product.photos[0]}.jpg`);
    }
    for (const t of ['Для каждой тренировки', 'Для матчей и турниров', 'Для тех, кто защищает ворота', 'Для тренировок, поездок и прогулок', 'Для дождливой и ветреной погоды']) {
      expect(screen.getByText(t)).toBeInTheDocument();
    }
  });

  it('живые цены отображаются в валюте клуба в списке и карточке', async () => {
    setCurrency('AMD');
    try {
      await openEquipment();
      const product = PRODUCTS.find(p => p.id === 'train')!;
      const row = screen.getByRole('button', { name: /Тренировочный комплект/ });
      expect(row).toHaveTextContent(product.price + 1 + ' AMD');
      fireEvent.click(row);
      expect(screen.getByText(product.price + 1 + ' AMD')).toBeInTheDocument();
    } finally { setCurrency('GEL'); }
  });

  it('п.3–4: тренировочный комплект: состав, правило клуба, размеры', async () => {
    await openEquipment();
    openProduct(/Тренировочный комплект/);
    expect(screen.getByText('Футболка, шорты и белые длинные тренировочные носки.')).toBeInTheDocument();
    expect(screen.getByText('Правило клуба')).toBeInTheDocument();
    expect(screen.getByText(/На тренировках используется только клубная экипировка/)).toBeInTheDocument();
    expect(screen.getByText('116 / 128 / 140 / 152 / 164 / S / M / L / XL')).toBeInTheDocument();
  });

  it('п.3, 5: игровой комплект: персонализация, материалы, без опечатки, два фото', async () => {
    await openEquipment();
    openProduct(/Игровой комплект/);
    expect(screen.getByText('Игровая футболка, синие шорты и белые гетры.')).toBeInTheDocument();
    for (const l of ['Персонализация', 'Материалы', 'Кому нужен']) expect(screen.getByText(l)).toBeInTheDocument();
    expect(screen.getByText(/флаг в контуре карты Грузии/)).toBeInTheDocument();
    expect(screen.getByText(/Легкий жаккард 115 г\/м²/)).toBeInTheDocument();
    expect(screen.getByText(/для всех желающих персонализации/)).toBeInTheDocument();
    expect(screen.queryByText(/желающтх/)).toBeNull();
    const srcs = screen.getAllByRole('img').map(i => i.getAttribute('src'));
    expect(srcs).toEqual(expect.arrayContaining(['/img/kit-game.jpg', '/img/kit-game-back.jpg']));
  });

  it('п.3: вратарский комплект', async () => {
    await openEquipment();
    openProduct(/Вратарский комплект/);
    expect(screen.getByText('Оранжевая вратарская футболка, синие шорты и гетры.')).toBeInTheDocument();
    expect(screen.getByText('Клубные цвета')).toBeInTheDocument();
    expect(screen.getByText(/Фамилия и номер наносятся так же, как на игровой форме/)).toBeInTheDocument();
  });

  it('п.3–4: костюм: секции, размеры, таблица по росту сохранена', async () => {
    await openEquipment();
    openProduct(/Спортивный костюм/);
    for (const l of ['В комплекте', 'Детали', 'Нанесение']) expect(screen.getByText(l)).toBeInTheDocument();
    expect(screen.getByText('128 / 134 / 140 / 146 / 152 / 158 / 164 / 170 / S / M / L / XL')).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: '128' })).toBeInTheDocument();
  });

  it('п.3–4: дождевик: конструкция, нанесение, примерка', async () => {
    await openEquipment();
    openProduct(/Дождевик/);
    for (const l of ['Конструкция', 'Нанесение', 'Примерка']) expect(screen.getByText(l)).toBeInTheDocument();
    expect(screen.getByText(/с учетом одежды, которую ребенок будет носить под дождевиком/)).toBeInTheDocument();
    expect(screen.getByText('128 / 134 / 140 / 146 / 152 / 158 / 164 / 170 / S / M / L / XL')).toBeInTheDocument();
  });

  it('старых свойств, которых нет в PDF, на экране нет', async () => {
    await openEquipment();
    for (const n of [/Тренировочный комплект/, /Игровой комплект/]) {
      openProduct(n);
      expect(screen.queryByText(/ионами серебра|Антибактериальн/i)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    }
  });

  it('не обещает статическую цену комплекта или условия рассрочки без подтвержденного источника', async () => {
    await openEquipment();
    expect(screen.getByText('Скидку за комплект посчитает клуб.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/525 GEL|620 GEL|95 GEL|3 месяца без процентов|15\s?%/);
  });

  it('размеры и заказ, кнопки ведут в чаты без неподтвержденного срока выдачи', async () => {
    await openEquipment();
    expect(screen.getByRole('heading', {name:'Размеры и заказ'})).toBeInTheDocument();
    expect(screen.queryByText('Изготовление от 2 до 4 недель после заказа')).toBeNull();
    expect(screen.getByRole('link', {name:'Заказать'})).toHaveAttribute('href','https://t.me/fc_kickstart_tbs_admin');
    expect(screen.getByRole('link', {name:'Вопросы по рассрочке'})).toHaveAttribute('href','https://t.me/coach_siordia');
  });

  it('п.5: каждое фото товара есть в редакторе админа и в web/public/img', () => {
    const keys = [...PRODUCTS.flatMap(p => p.photos), 'kit-lineup', 'kit-game-back'];
    const slots = new Set(PHOTO_SLOTS.map(s => s.key));
    for (const k of keys) {
      expect(slots.has(k), `слот ${k}`).toBe(true);
      const f = imgs[`../../public/img/${k}.jpg`];
      expect(f, `файл ${k}.jpg`).toBeDefined();
      expect(f.length, `размер ${k}.jpg`).toBeGreaterThan(5000);
    }
  });

  it('п.10: стили нового блока без жестких цветов', () => {
    const block = kitCss.split('\n').filter(l => /^\.ks-eq-/.test(l)).join('\n');
    expect(block.length).toBeGreaterThan(50);
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(/);
  });
});
