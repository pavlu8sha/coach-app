import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { createElement as h } from 'react';
import { resetClubProfileCache, seedClubProfile, type ClubProfile } from './clubProfile';
import { KICKSTART_PROFILE } from '../test/clubProfileFixture';
import { CONSENT, consentFor, type ConsentText } from './consent';
import { supabase } from './supabase';

// #1236 этап 4, раздел Т (docs/SECOND_CLUB_LAUNCH_ACCEPTANCE.md): тексты и реквизиты Kickstart не видны другому клубу.
const B: ClubProfile = {
  clubId: 'club-b', title: 'Академия Б', shortTitle: null, logoUrl: null, channelUrl: null, adminChatUrl: 'https://t.me/club_b_admin',
  installmentChatUrl: null, botUsername: 'shared_bot', inviteCode: 'club-b', branches: [{ name: 'Стадион Б', map: null }],
};
const FOREIGN = /kick\s?start|599 85 78 25|siordia|GE11TB|TBCBGE22|Parfenov|Surami|Winter Camp/i;
const text = (c: ConsentText) => [c.heading, c.title, ...c.intro, ...c.sections.flatMap(s => [s.h, ...s.blocks.flat()]), ...c.agree].join('\n');

beforeEach(() => { vi.restoreAllMocks(); });
afterEach(cleanup);

describe('Т2: согласие', () => {
  it('Kickstart: прежний текст и версии', () => {
    expect(consentFor(KICKSTART_PROFILE, 'ru')).toBe(CONSENT.ru);
    expect(consentFor(KICKSTART_PROFILE, 'en')).toBe(CONSENT.en);
    expect(consentFor(KICKSTART_PROFILE, 'ka')).toBe(CONSENT.ka);
  });
  it.each(['ru', 'en', 'ka'] as const)('другой клуб (%s): свое название, свой контакт, своя версия', l => {
    const c = consentFor(B, l)!;
    expect(c.version).toBe(l === 'ru' ? 'club-2026-12-v1' : `club-2026-12-v1-${l}`);
    expect(text(c)).not.toMatch(FOREIGN);
    expect(text(c)).toContain('Академия Б');
    expect(text(c)).toContain('Telegram: @club_b_admin');
    expect(c.sections).toHaveLength(CONSENT[l].sections.length);
  });
  it('название с «$&» подставляется как есть', () => {
    expect(consentFor({ ...B, title: 'A $& B' }, 'ru')!.title).toContain('A $& B');
  });
  it('без чата администратора контактов Kickstart нет', () => {
    for (const l of ['ru', 'en', 'ka'] as const) expect(text(consentFor({ ...B, adminChatUrl: null }, l)!)).not.toMatch(FOREIGN);
  });
  it('паспорт не загружен: текста нет', () => { expect(consentFor(null, 'ru')).toBeNull(); });
  it('экран правил: до загрузки паспорта чужого текста нет', async () => {
    const { default: Privacy } = await import('../screens/Privacy');
    resetClubProfileCache();
    vi.spyOn(supabase, 'rpc').mockReturnValue(new Promise(() => {}) as never);
    const v = render(h(Privacy, { onBack: () => {} }));
    expect(v.container.textContent).not.toMatch(FOREIGN);
    expect(screen.getByRole('status').textContent).toContain('Загружаю правила клуба');
  });
  it('экран правил другого клуба', async () => {
    const { default: Privacy } = await import('../screens/Privacy');
    seedClubProfile(B);
    const v = render(h(Privacy, { onBack: () => {} }));
    expect(v.container.textContent).toContain('Академия Б · ');
    expect(v.container.textContent).not.toMatch(FOREIGN);
  });
});

describe('Т1: реквизиты', () => {
  const mount = async (p: ClubProfile) => {
    const { default: Editor } = await import('../screens/PaymentInfoEditor');
    seedClubProfile(p);
    vi.spyOn(supabase, 'from').mockReturnValue({ select: () => ({ limit: async () => ({ data: [], error: null }) }) } as never);
    const v = render(h(Editor));
    await screen.findByText(/Реквизиты еще не опубликованы/);
    return v;
  };
  const values = (v: { container: HTMLElement }) => [...v.container.querySelectorAll('input,textarea')].map(x => (x as HTMLInputElement).value).join('|');
  it('другой клуб: форма пустая, утвержденных значений Kickstart нет', async () => {
    const v = await mount(B);
    expect(values(v).replaceAll('|', '')).toBe('');
    expect(screen.queryByText('Вернуть утвержденные значения')).toBeNull();
    screen.getByText('Добавить раздел').click();
    await screen.findByLabelText('Заголовок раздела 2');
    expect((screen.getByText('Сохранить') as HTMLButtonElement).disabled).toBe(true);
  });
  it('Kickstart: прежние начальные значения', async () => {
    const v = await mount(KICKSTART_PROFILE);
    expect(values(v)).toContain('GE11TB7050036080100015');
    expect(screen.queryByText('Добавить раздел')).toBeNull();
  });
});

describe('Т5: требование к форме', () => {
  const Probe = async () => {
    const { useEquipmentRequirement } = await import('./equipment');
    return function P() { return h('p', { 'data-testid': 't' }, useEquipmentRequirement()); };
  };
  it('другой клуб без своего текста: пусто', async () => {
    seedClubProfile(B);
    const rpc = vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: null, error: null } as never);
    render(h(await Probe()));
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(screen.getByTestId('t').textContent).toBe('');
  });
  it('Kickstart: утвержденный текст сразу', async () => {
    seedClubProfile(KICKSTART_PROFILE);
    vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: null, error: null } as never);
    render(h(await Probe()));
    expect(screen.getByTestId('t').textContent).toContain('FC Kickstart');
  });
});

describe('Т4: подпись на карточке', () => {
  const Probe = async () => {
    const { useCardBrand } = await import('./cardBrand');
    return function P() { return h('p', { 'data-testid': 'b' }, JSON.stringify(useCardBrand())); };
  };
  it.each([[KICKSTART_PROFILE, '{"own":true,"name":"KICKSTART","footer":"FC KICKSTART"}'], [B, '{"own":false,"name":"АКАДЕМИЯ Б","footer":"АКАДЕМИЯ Б"}'], [null, '{"own":false,"name":"","footer":""}']] as const)('%#', async (p, want) => {
    seedClubProfile(p);
    render(h(await Probe()));
    expect(screen.getByTestId('b').textContent).toBe(want);
  });
});

describe('Т3: «О клубе», фото и филиалы', () => {
  it.each(['guest', 'parent', 'child', 'coach'] as const)('другой клуб, роль %s: ни текста, ни фото Kickstart', async role => {
    seedClubProfile(B);
    const { default: About } = await import('../screens/About');
    const v = render(h(About, { role, onChangeRole: () => {}, cabinet: role === 'parent' }));
    await waitFor(() => expect(v.container.textContent).toContain('Академия Б'));
    expect(v.container.textContent).not.toMatch(FOREIGN);
    expect(v.container.textContent).not.toMatch(/GEL|Чемпионаты|Индивидуальные|Три филиала/);
    expect(v.container.innerHTML).not.toContain('/img/');
  });
  it('списки филиалов: Kickstart прежний, другой клуб из паспорта', async () => {
    const { useBranchNames } = await import('./branches');
    const P = () => h('p', { 'data-testid': 'n' }, useBranchNames().join(','));
    seedClubProfile(B);
    const v = render(h(P));
    expect(screen.getByTestId('n').textContent).toBe('Стадион Б');
    v.unmount();
    seedClubProfile(KICKSTART_PROFILE);
    render(h(P));
    expect(screen.getByTestId('n').textContent).toBe('Red Garden,Isani,Ortachala');
  });
  it('фото клуба не остаются следующему пользователю устройства', async () => {
    const { photosAuthEvent, usePhotoOverride, resetPhotoCache } = await import('./photos');
    resetPhotoCache();
    seedClubProfile(KICKSTART_PROFILE);
    const from = vi.spyOn(supabase, 'from').mockReturnValue({ select: (c: string) => c === 'key'
      ? Promise.resolve({ data: [{ key: 'club-logo' }], error: null })
      : { eq: () => ({ limit: async () => ({ data: [{ data: 'data:A' }], error: null }) }) } } as never);
    const P = () => h('p', { 'data-testid': 'ph' }, usePhotoOverride('club-logo') ?? '');
    photosAuthEvent('SIGNED_IN', { user: { id: 'a' } });
    const v = render(h(P));
    await waitFor(() => expect(screen.getByTestId('ph').textContent).toBe('data:A'));
    v.unmount();
    photosAuthEvent('SIGNED_OUT', null);
    from.mockReturnValue({ select: () => new Promise(() => {}) } as never);
    render(h(P));
    expect(screen.getByTestId('ph').textContent).toBe('');
  });
});
