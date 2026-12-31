import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AppOwner from './AppOwner';
import PlatformClubColor, { type PlatformColorPort, type PlatformColorSnapshot } from '../ui/PlatformClubColor';
import { fake } from '../test/fakeSupabase';
import { backStack } from '../nav/backStack';
import { dirtyGuard } from '../nav/dirtyGuard';
import { PlatformColorError, platformClubColorPort, type PlatformColorReceipt } from '../lib/platformClubColor';
import { setLangForTests, tr } from '../i18n';
import { EN } from '../i18n/en';
import { KA } from '../i18n/ka';
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined); });
afterEach(() => setLangForTests(null));
const clubs = [ {id:'a',title:'FC Atlas',created_on:'2026-12-01',players:0,groups:0,last_training:null,owners:[]}, {id:'b',title:'FC Nova',created_on:'2026-12-01',players:0,groups:0,last_training:null,owners:[]} ];
function fixture() {
 fake.rpc.app_clubs = () => clubs;
 const values: Record<string, PlatformColorSnapshot> = {a:{clubId:'a',color:'#00632f',revision:1},b:{clubId:'b',color:null,revision:0}};
 const list=vi.fn(async()=>Object.values(values).map(v=>({...v})));
 const read=vi.fn(async (id:string) => ({...values[id]}));
 const write=vi.fn<PlatformColorPort['write']>(async snapshot => {
   const old=values[snapshot.clubId];
   if (old.color===snapshot.color) return {...old,changed:false};
   if (snapshot.expectedRevision!==old.revision) throw new PlatformColorError('conflict');
   values[snapshot.clubId]={clubId:snapshot.clubId,color:snapshot.color,revision:old.revision+1};
   return {...values[snapshot.clubId],changed:true};
 });
 return {values,port:{list,read,write}};
}
const open=async (id:number) => {const card=await screen.findByText(clubs[id].title);fireEvent.click(await within(card.closest('article')!).findByRole('button',{name:'Цвет клуба'}));await screen.findByRole('radio',{name:'Красный'});};
const chooseRed=()=>fireEvent.click(screen.getByRole('radio',{name:'Красный'}));
const save=()=>fireEvent.click(screen.getByRole('button',{name:'Сохранить цвет'}));
const confirm=()=>fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Сохранить цвет'}));
const back=()=>fireEvent.click(screen.getByRole('button',{name:'Назад'}));

it('ordinary AppOwner remains read-only without a server adapter',async()=>{
 const {port}=fixture();fake.rpc.app_club_colors=()=>({error:{code:'PGRST202',message:'missing'}});render(<AppOwner/>);await screen.findByText('FC Atlas');await waitFor(()=>expect(fake.rpcCalls('app_club_colors')).toHaveLength(1));expect(screen.queryByText('Цвет клуба')).toBeNull();expect(port.read).not.toHaveBeenCalled();expect(fake.rpcCalls('club_setting_write')).toHaveLength(0);
});
it('explicit club, palette previews, confirmation then authoritative read; other club and platform cache untouched',async()=>{
 const {port,values}=fixture();render(<AppOwner colorPort={port}/>);
 await screen.findByText(/Текущий цвет: #00632f/);await screen.findByText(/Текущий цвет: Стандартный/);await open(0);
 expect(screen.getByRole('group',{name:'Светлая тема'})).toBeInTheDocument();expect(screen.getByRole('group',{name:'Темная тема'})).toBeInTheDocument();
 const old=document.documentElement.style.getPropertyValue('--ks-fill');chooseRed();save();
 const dialog=screen.getByRole('dialog');expect(dialog).toHaveTextContent('FC Atlas');expect(dialog).toHaveTextContent('#c8102e');expect(port.write).not.toHaveBeenCalled();confirm();
 expect(await screen.findByText(/Сохранено\./)).toBeInTheDocument();expect(port.write).toHaveBeenCalledWith({clubId:'a',color:'#c8102e',expectedRevision:1});expect(port.read).toHaveBeenLastCalledWith('a');expect(values.b.color).toBe(null);
 expect(document.documentElement.style.getPropertyValue('--ks-fill')).toBe(old);expect(localStorage.getItem('ks-club-color')).toBeNull();expect(fake.rpcCalls('club_setting_write')).toHaveLength(0);
 back();expect(await screen.findByText(/Текущий цвет: #c8102e/)).toBeInTheDocument();await open(1);expect(screen.getByRole('radio',{name:'Стандартный'})).toBeChecked();
});
it('reset is a draft until explicit confirmation; cancel/discard keep original',async()=>{
 const {port,values}=fixture();render(<AppOwner colorPort={port}/>);await open(0);
 fireEvent.click(screen.getByRole('button',{name:'Вернуть стандартный'}));expect(screen.getByRole('radio',{name:'Стандартный'})).toBeChecked();save();fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Отмена'}));expect(port.write).not.toHaveBeenCalled();
 back();expect(screen.getByRole('dialog')).toHaveTextContent('Выйти без сохранения цвета?');fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Отмена'}));save();confirm();await screen.findByText(/Сохранено\./);
 expect(values.a.color).toBe(null);expect(port.write).toHaveBeenCalledTimes(1);
});
it('read error is not standard; retry gets real color; malformed snapshot rejected',async()=>{
 const {port}=fixture();port.read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({clubId:'b',color:null,revision:0});
 render(<PlatformClubColor club={clubs[0]} port={port} onBack={vi.fn()}/>);await screen.findByRole('alert');expect(screen.queryByRole('radio',{name:'Стандартный'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Повторить'}));await screen.findByRole('alert');expect(screen.queryByRole('radio',{name:'Стандартный'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Повторить'}));expect(await screen.findByRole('radio',{name:/MyFCApp/})).toBeChecked();
});
it('lost write reply locks retry until authoritative read; never overwrites new revision',async()=>{
 const {port,values}=fixture();port.write.mockImplementationOnce(async()=>{values.a={clubId:'a',revision:2,color:'#0a4fd0'};throw new Error('unknown outcome');});
 render(<AppOwner colorPort={port}/>);await open(0);chooseRed();save();confirm();expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось подтвердить сохранение.');expect(screen.getByRole('button',{name:'Сохранить цвет'})).toBeDisabled();expect(dirtyGuard.isDirty()).toBe(true);back();expect(screen.getByRole('dialog')).toHaveTextContent('Сохранение не подтверждено. Вернуться к списку?');fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Отмена'}));
 fireEvent.click(screen.getByRole('button',{name:'Проверить текущий цвет'}));await screen.findByText(/Текущий цвет обновлен/);await waitFor(()=>expect(dirtyGuard.isDirty()).toBe(false));expect(screen.getByRole('radio',{name:'Синий'})).toBeChecked();expect(port.write).toHaveBeenCalledTimes(1);chooseRed();save();confirm();await screen.findByText(/Сохранено\./);expect(port.write.mock.calls[1][0].expectedRevision).toBe(2);
});
it('late read for closed club cannot replace another club; native button does one step and no browser duplicate',async()=>{
 const {port}=fixture();const handlers=new Set<()=>void>();const native={show:vi.fn(),hide:vi.fn(),onClick:(h:()=>void)=>handlers.add(h),offClick:(h:()=>void)=>handlers.delete(h)};
 vi.stubGlobal('Telegram',{WebApp:{initData:'synthetic',BackButton:native,themeParams:{}}});
 const seed=backStack().register(vi.fn());seed();
 render(<AppOwner colorPort={port}/>);await screen.findByText(/Текущий цвет: #00632f/);
 let late:(s:PlatformColorSnapshot)=>void=()=>{};port.read.mockImplementationOnce(()=>new Promise(r=>{late=r}));
 fireEvent.click(within(screen.getByText('FC Atlas').closest('article')!).getByRole('button',{name:'Цвет клуба'}));await screen.findByText('Загрузка цвета клуба…');
 expect(handlers.size).toBe(1);expect(screen.queryByRole('button',{name:'Назад'})).toBeNull();act(()=>handlers.forEach(h=>h()));
 await open(1);expect(screen.getByRole('radio',{name:'Стандартный'})).toBeChecked();await act(async()=>late({clubId:'a',color:'#c8102e',revision:9}));expect(screen.getByRole('radio',{name:'Стандартный'})).toBeChecked();
 chooseRed();save();expect(screen.getByRole('dialog')).toBeInTheDocument();act(()=>handlers.forEach(h=>h()));expect(screen.queryByRole('dialog')).toBeNull();expect(port.write).not.toHaveBeenCalled();
 act(()=>handlers.forEach(h=>h()));expect(screen.getByRole('dialog')).toHaveTextContent('Выйти без сохранения цвета?');fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Выйти'}));expect(await screen.findByText('FC Nova')).toBeInTheDocument();expect(backStack().size()).toBe(0);
});
it('busy save blocks Back, success must be reread, no second write',async()=>{
 const {port}=fixture();let finish:(r:PlatformColorReceipt)=>void=()=>{};port.write.mockImplementationOnce(()=>new Promise(r=>{finish=r}));const close=vi.fn();render(<PlatformClubColor club={clubs[0]} port={port} onBack={close}/>);await screen.findByRole('radio',{name:'Красный'});chooseRed();save();confirm();expect(dirtyGuard.isDirty()).toBe(true);back();expect(close).not.toHaveBeenCalled();expect(port.write).toHaveBeenCalledTimes(1);
 await act(async()=>finish({clubId:'a',color:'#c8102e',revision:2,changed:true}));await screen.findByText(/Текущий цвет изменился/);expect(dirtyGuard.isDirty()).toBe(false);expect(screen.queryByText(/Сохранено\./)).toBeNull();expect(screen.getByRole('radio',{name:/MyFCApp/})).toBeChecked();
});

it.each(['ru','en','ka'] as const)('localized explicit club and previews in %s', async lang => {
 setLangForTests(lang); const {port}=fixture();
 render(<PlatformClubColor club={clubs[0]} port={port} onBack={vi.fn()}/>);
 for (const key of ['Светлая тема','Темная тема','Цвет клуба','Изменение относится только к выбранному клубу. Цвет кабинета платформы не меняется.','Не удалось подтвердить сохранение. Повторите ту же операцию или проверьте текущий цвет.','Проверить текущий цвет','Изменить цвет этого клуба?']) {
  expect(EN[key]).toBeTruthy(); expect(KA[key]).toBeTruthy();
 }
 const light=await screen.findByRole('group',{name:tr('Светлая тема')});const dark=screen.getByRole('group',{name:tr('Темная тема')});
 expect(screen.getByRole('heading',{name:tr('Цвет клуба')})).toBeInTheDocument();expect(screen.getByText('FC Atlas')).toBeInTheDocument();
 for (const name of ['Стандартный','Красный','Бордовый','Оранжевый','Желтый','Зеленый','Бирюзовый','Голубой','Синий','Фиолетовый','Черный']) expect(screen.getByRole('radio',{name:tr(name)})).toBeInTheDocument();
 if (lang !== 'ru') expect(screen.queryByRole('radio',{name:'Красный'})).toBeNull();
 expect(light.style.getPropertyValue('--ks-bg')).not.toBe(dark.style.getPropertyValue('--ks-bg'));
 const field=screen.getByLabelText(tr('Свой цвет, код'));fireEvent.change(field,{target:{value:'#ffffff'}});expect(screen.getByRole('alert')).toBeInTheDocument();expect(screen.getByRole('button',{name:tr('Сохранить цвет')})).toBeDisabled();
 fireEvent.change(field,{target:{value:'#c8102e'}});fireEvent.click(screen.getByRole('button',{name:tr('Сохранить цвет')}));expect(screen.getByRole('dialog')).toHaveTextContent('FC Atlas');expect(screen.getByRole('dialog')).toHaveTextContent(tr('Новый цвет увидят пользователи выбранного клуба.'));
 expect(port.write).not.toHaveBeenCalled();
});

it('existing one-time invitation and unsaved note survive color editor round trip',async()=>{
 const {port}=fixture();fake.rpc.club_invite_list=()=>[];fake.rpc.club_invite_create=()=>({id:'synthetic-i',token:'a'.repeat(32)});
 render(<AppOwner colorPort={port}/>);fireEvent.click(screen.getByRole('button',{name:'Приглашения'}));fireEvent.click(await screen.findByRole('button',{name:'Создать ссылку'}));
 const link='https://t.me/myfcapp_bot?startapp=new_'+ 'a'.repeat(32);expect(await screen.findByText(link)).toBeVisible();
 fireEvent.change(screen.getByLabelText('Для кого ссылка'),{target:{value:'Unsent invite note'}});expect(dirtyGuard.isDirty()).toBe(true);
 const ask=vi.fn(async()=>false);dirtyGuard.setAsker(ask);
 fireEvent.click(screen.getByRole('button',{name:'Клубы'}));await open(0);expect(screen.getByText(link)).not.toBeVisible();expect(dirtyGuard.isDirty()).toBe(true);
 back();expect(await screen.findByRole('button',{name:'Приглашения'})).toBeVisible();expect(ask).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Приглашения'}));expect(screen.getByText(link)).toBeVisible();expect(screen.getByLabelText('Для кого ссылка')).toHaveValue('Unsent invite note');
 expect(fake.rpcCalls('club_invite_create')).toHaveLength(1);expect(port.write).not.toHaveBeenCalled();
});

it('dirty color-only draft protects browser close/reload, cancel and reset clear without writes',async()=>{
 const {port}=fixture();render(<PlatformClubColor club={clubs[0]} port={port} onBack={vi.fn()}/>);await screen.findByRole('radio',{name:'Красный'});
 const beforeUnload=()=>{ const ev=new Event('beforeunload',{cancelable:true});window.dispatchEvent(ev);return ev.defaultPrevented; };
 expect(dirtyGuard.isDirty()).toBe(false);expect(beforeUnload()).toBe(false);chooseRed();expect(dirtyGuard.isDirty()).toBe(true);expect(beforeUnload()).toBe(true);
 back();expect(screen.getByRole('dialog')).toHaveTextContent('Выйти без сохранения цвета?');fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Отмена'}));expect(dirtyGuard.isDirty()).toBe(true);
 fireEvent.click(screen.getByRole('radio',{name:/MyFCApp/}));expect(dirtyGuard.isDirty()).toBe(false);expect(beforeUnload()).toBe(false);expect(port.write).not.toHaveBeenCalled();
});
it('dirty color-only draft enables Telegram closing confirmation and clears it on clean/unmount',async()=>{
 const {port}=fixture();const enable=vi.fn(),disable=vi.fn();vi.stubGlobal('Telegram',{WebApp:{initData:'synthetic',enableClosingConfirmation:enable,disableClosingConfirmation:disable,themeParams:{}}});
 const view=render(<PlatformClubColor club={clubs[0]} port={port} onBack={vi.fn()}/>);await screen.findByRole('radio',{name:'Красный'});chooseRed();expect(enable).toHaveBeenCalledTimes(1);expect(dirtyGuard.isDirty()).toBe(true);
 fireEvent.click(screen.getByRole('radio',{name:/MyFCApp/}));expect(disable).toHaveBeenCalledTimes(1);chooseRed();expect(enable).toHaveBeenCalledTimes(2);view.unmount();expect(disable).toHaveBeenCalledTimes(2);expect(dirtyGuard.isDirty()).toBe(false);expect(port.write).not.toHaveBeenCalled();
});

it('unknown response: explicit retry reuses exact revision and color, idempotent unchanged receipt succeeds',async()=>{
 const {port,values}=fixture();port.write.mockImplementationOnce(async a=>{values.a={clubId:'a',color:a.color,revision:2};throw new Error('lost response');});
 render(<AppOwner colorPort={port}/>);await open(0);chooseRed();save();confirm();expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось подтвердить сохранение.');
 const first=port.write.mock.calls[0][0];expect(Object.isFrozen(first)).toBe(true);expect(port.write).toHaveBeenCalledTimes(1);fireEvent.click(screen.getByRole('button',{name:'Повторить сохранение'}));
 await screen.findByText(/Сохранено\./);expect(port.write).toHaveBeenCalledTimes(2);expect(port.write.mock.calls[1][0]).toBe(first);expect(first.expectedRevision).toBe(1);expect(values.a.revision).toBe(2);
});
it('known conflict reads new state; no automatic second write, new confirmation uses new revision',async()=>{
 const {port,values}=fixture();port.write.mockImplementationOnce(async()=>{values.a={clubId:'a',color:'#0a4fd0',revision:5};throw new PlatformColorError('conflict');});
 render(<AppOwner colorPort={port}/>);await open(0);chooseRed();save();confirm();await screen.findByText(/Текущий цвет изменился/);expect(port.write).toHaveBeenCalledTimes(1);expect(screen.getByRole('radio',{name:'Синий'})).toBeChecked();
 expect(screen.queryByRole('button',{name:'Повторить сохранение'})).toBeNull();chooseRed();save();expect(port.write).toHaveBeenCalledTimes(1);confirm();await screen.findByText(/Сохранено\./);expect(port.write.mock.calls[1][0].expectedRevision).toBe(5);
});
it('successful receipt with failed follow-up read allows reads only, not another write',async()=>{
 const {port}=fixture();render(<AppOwner colorPort={port}/>);await open(0);chooseRed();port.read.mockRejectedValueOnce(new Error('offline'));save();confirm();expect(await screen.findByText(/Сохранение подтверждено. Не удалось/)).toBeInTheDocument();expect(screen.queryByRole('button',{name:'Повторить сохранение'})).toBeNull();expect(port.write).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByRole('button',{name:'Проверить текущий цвет'}));await screen.findByText(/Сохранение подтверждено. Текущий цвет обновлен/);expect(port.write).toHaveBeenCalledTimes(1);
});
it.each(['forbidden','missing-club','unavailable'] as const)('known %s closes editor and never retries write',async kind=>{
 const {port}=fixture();port.write.mockRejectedValueOnce(new PlatformColorError(kind));render(<AppOwner colorPort={port}/>);await open(0);chooseRed();save();confirm();await screen.findByRole('heading',{name:'Клубы'});expect(screen.queryByRole('heading',{name:'Цвет клуба'})).toBeNull();expect(port.write).toHaveBeenCalledTimes(1);if(kind!=='missing-club')expect(screen.queryByRole('button',{name:'Цвет клуба'})).toBeNull();
});
it('real adapter under fake Supabase: one bulk call, join by ID, missing row unknown; exact three write args',async()=>{
 fixture();const calls=vi.fn((a?:{p_club?:string})=>a?.p_club?[{club_id:'a',color:'#00632f',revision:19}]:[{club_id:'a',color:'#00632f',revision:19}]);fake.rpc.app_club_colors=calls;
 fake.rpc.app_club_color_set=()=>({club_id:'a',color:'#c8102e',revision:20,changed:true});
 render(<AppOwner/>);await screen.findByText(/Текущий цвет: #00632f/);expect(within(screen.getByText('FC Nova').closest('article')!).getByText('Не удалось получить текущий цвет.')).toBeInTheDocument();expect(fake.rpcCalls('app_club_colors')).toHaveLength(1);
 await open(0);chooseRed();save();confirm();await screen.findByText(/Текущий цвет изменился/);expect(fake.rpcCalls('app_club_color_set')).toEqual([{p_club:'a',p_color:'#c8102e',p_revision:19}]);expect(fake.rpcCalls('app_club_colors')).toEqual([undefined,{p_club:'a'},{p_club:'a'}]);expect(fake.rpcCalls('club_setting_write')).toHaveLength(0);
});
it('adapter rejects unsafe revision, wrong club or malformed receipt; accepts legacy light hex for read',async()=>{
 fake.rpc.app_club_colors=()=>[{club_id:'a',color:'#ffffff',revision:0}];expect(await platformClubColorPort.read('a')).toEqual({clubId:'a',color:'#ffffff',revision:0});
 fake.rpc.app_club_colors=()=>[{club_id:'a',color:null,revision:Number.MAX_SAFE_INTEGER+1}];await expect(platformClubColorPort.list()).rejects.toMatchObject({kind:'unknown'});
 fake.rpc.app_club_colors=()=>[{club_id:'b',color:null,revision:0}];await expect(platformClubColorPort.read('a')).rejects.toMatchObject({kind:'unknown'});
 fake.rpc.app_club_color_set=()=>({club_id:'b',color:'#c8102e',revision:2,changed:true});await expect(platformClubColorPort.write({clubId:'a',color:'#c8102e',expectedRevision:1})).rejects.toMatchObject({kind:'unknown'});
});

it.each([
 ['42501','forbidden','forbidden'],['P0002','club not found','missing-club'],['22023','bad color','bad-color'],['22023','color too light','light'],['22023','revision required','revision'],['55000','conflict','conflict'],['PGRST202','missing','unavailable'],['0A000','color requires read committed','unknown'],
])('adapter maps exact server code %s / %s to %s',async(code,message,kind)=>{
 fake.rpc.app_club_color_set=()=>({error:{code,message}});
 await expect(platformClubColorPort.write({clubId:'a',color:'#c8102e',expectedRevision:0})).rejects.toMatchObject({kind});
 expect(fake.rpcCalls('app_club_color_set')).toEqual([{p_club:'a',p_color:'#c8102e',p_revision:0}]);
});
it('legacy nearly-white saved hex is visible, not standard; no dirty warning until actual edit, can safely reset',async()=>{
 const {port,values}=fixture();values.a={clubId:'a',color:'#ffffff',revision:8};render(<PlatformClubColor club={clubs[0]} port={port} onBack={vi.fn()}/>);
 expect(await screen.findByText('#ffffff')).toBeInTheDocument();expect(screen.getByRole('alert')).toHaveTextContent('Цвет слишком светлый');expect(dirtyGuard.isDirty()).toBe(false);expect(screen.getByRole('button',{name:'Сохранить цвет'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Вернуть стандартный'}));expect(dirtyGuard.isDirty()).toBe(true);save();confirm();await screen.findByText(/Сохранено\./);expect(port.write).toHaveBeenCalledWith({clubId:'a',color:null,expectedRevision:8});
});
