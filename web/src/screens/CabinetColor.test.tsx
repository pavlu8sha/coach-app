import { fireEvent, render, screen, within, act } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import AppOwner from './AppOwner';
import { backStack } from "../nav/backStack";
import { NavProvider } from '../nav';
import { readCabinetColor, saveCabinetColor } from '../lib/theme';
import { applyTelegramTheme, setClubColor } from '../ui/telegram-theme';
import { standardTheme, clubTheme } from '../ui/clubTheme';
import { setLangForTests } from '../i18n';

beforeEach(() => { fake.rpc.app_clubs = () => []; vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
const fixture = (id = 'ownerA', current = () => true) => <NavProvider initial="home"><AppOwner accountId={id} current={current} /></NavProvider>;
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Цвет кабинета' }));
const red = () => fireEvent.click(screen.getByRole('radio', { name: 'Красный' }));
const confirm = () => { fireEvent.click(screen.getByRole('button', { name: 'Сохранить цвет' })); const dialog = screen.getByRole('dialog'); expect(wrapper()).toContainElement(dialog); fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить цвет' })); };
const wrapper = () => document.querySelector<HTMLElement>('[data-owner-cabinet]')!;
it('reads informative clubs only; personal preview and save do not write any club RPC or root tokens', async () => {
  fake.rpc.app_clubs = () => [{ id: 'c', title: 'Other club', players: 0, groups: 0, created_on: '2026-12-30', owners: [] }];
  setClubColor('#00632f');
  const rootBefore = document.documentElement.style.cssText;
  render(fixture());
  expect(await screen.findByText('Other club')).toBeVisible();
  expect(screen.queryByRole('button', {name:'Цвет клуба'})).toBeNull();
  expect(wrapper().style.getPropertyValue('--ks-fill')).toBe(standardTheme('light').fill);
  open(); red();
  expect(readCabinetColor('ownerA')).toBeNull();
  expect(wrapper().style.getPropertyValue('--ks-fill')).toBe(standardTheme('light').fill);
  confirm();
  expect(readCabinetColor('ownerA')).toBe('#c8102e');
  expect(wrapper().style.getPropertyValue('--ks-fill')).toBe(clubTheme('#c8102e','light').fill);
  expect(document.documentElement.style.cssText).toBe(rootBefore);
  expect(fake.rpcCalls('app_club_colors')).toHaveLength(0);
  expect(fake.rpcCalls('app_club_color_set')).toHaveLength(0);
  expect(fake.rpcCalls('club_setting_write')).toHaveLength(0);
});
it('account switch unmounts old draft and reads only own preference; logout unmount leaves root untouched', () => {
  saveCabinetColor('ownerA','#c8102e'); saveCabinetColor('ownerB','#00632f');
  const rootBefore = document.documentElement.style.cssText;
  const view=render(fixture()); open(); fireEvent.click(screen.getByRole('radio',{name:'Синий'}));
  view.rerender(fixture('ownerB'));
  expect(screen.queryByRole('radio')).toBeNull();
  expect(wrapper().style.getPropertyValue('--ks-fill')).toBe('#00632f');
  expect(readCabinetColor('ownerA')).toBe('#c8102e');
  view.unmount();
  expect(wrapper()).toBeNull();
  expect(document.documentElement.style.cssText).toBe(rootBefore);
});
it('rejects invalid and too-light HEX, normalizes and persists custom color, confirms reset', () => {
  render(fixture()); open();
  const field=screen.getByLabelText('Свой цвет, код');
  for(const value of ['xyz','#ffffff']) {fireEvent.change(field,{target:{value}}); expect(screen.getByRole('button',{name:'Сохранить цвет'})).toBeDisabled();}
  fireEvent.change(field,{target:{value:'#AB1234'}});confirm();expect(readCabinetColor('ownerA')).toBe('#ab1234');
  fireEvent.click(screen.getByRole('button',{name:'Вернуть стандартный'}));expect(readCabinetColor('ownerA')).not.toBeNull();confirm();expect(readCabinetColor('ownerA')).toBeNull();
});
it('storage failure and obsolete account refuse saving', () => {
  let current=true;render(fixture('ownerA',()=>current));open();red();current=false;confirm();expect(screen.getByRole('alert')).toHaveTextContent('Не удалось сохранить');expect(readCabinetColor('ownerA')).toBeNull();
  current=true;vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('blocked')});confirm();expect(screen.getByRole('alert')).toHaveTextContent('Не удалось сохранить');
});
it('native Back is one callback; discard keeps one-time invite and removes listener', async () => {
  fake.rpc.club_invite_list=()=>[];fake.rpc.club_invite_create=()=>({id:'i',token:'a'.repeat(32)});
  const handlers=new Set<()=>void>();vi.stubGlobal('Telegram',{WebApp:{initData:'signed',BackButton:{show:vi.fn(),hide:vi.fn(),onClick:(f:()=>void)=>handlers.add(f),offClick:(f:()=>void)=>handlers.delete(f)}}});
  render(fixture());fireEvent.click(screen.getByRole('button',{name:'Приглашения'}));fireEvent.click(await screen.findByRole('button',{name:'Создать ссылку'}));const link=await screen.findByText('https://t.me/myfcapp_bot?startapp=new_'+ 'a'.repeat(32));
  open();red();expect(handlers.size).toBe(1);act(()=>[...handlers][0]());expect(screen.getByRole('dialog')).toBeVisible();fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Выйти'}));expect(link).toBeVisible();expect(backStack().size()).toBe(0);act(()=>[...handlers][0]());expect(screen.queryByRole("dialog")).toBeNull();expect(readCabinetColor('ownerA')).toBeNull();
});
it.each([['en','Cabinet color','Red'],['ka','კაბინეტის ფერი','წითელი']] as const)('localizes %s palette', (lang,title,redName) => {
  setLangForTests(lang);try {render(fixture());fireEvent.click(screen.getByRole('button',{name:title}));expect(screen.getByRole('heading',{name:title})).toBeVisible();expect(screen.getByRole('radio',{name:redName})).toBeVisible();} finally {setLangForTests(null);}
});
it('dark theme changes scoped tokens and never mutates root color', () => {
  saveCabinetColor('ownerA','#c8102e');vi.stubGlobal('Telegram',{WebApp:{initData:'signed',colorScheme:'dark',themeParams:{}}});applyTelegramTheme();const rootBefore=document.documentElement.style.cssText;
  render(fixture());expect(wrapper().style.getPropertyValue('--ks-fill')).toBe(clubTheme('#c8102e','dark').fill);expect(document.documentElement.style.cssText).toBe(rootBefore);
});
