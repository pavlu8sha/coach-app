import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import { useNavStore } from '../nav';
import { defaultCardOpts, saveCardOpts } from '../lib/playerCard';
import * as photoCut from '../lib/photoCut';
import * as card from '../lib/playerCard';
import { seasonStart } from '../lib/seasonStats';
import { clubDay } from '../lib/clubTime';
import { setLangForTests } from '../i18n';
import { resetClubProfileCache } from '../lib/clubProfile';
import { KICKSTART_ROW } from '../test/clubProfileFixture';
import Home from './Home';
import ChildHome from './ChildHome';

const mk = (id: string, name: string, group: string, number: number) => ({
  id, full_name: name, birth_date: '2016-04-11', groups: { name: group },
  player_profiles: { first_name: name.split(' ')[0], last_name: name.split(' ').slice(1).join(' '), primary_position: 'Нападающий',
    jersey_number: number, jersey_team: group.split('-')[0], jersey_season_start: seasonStart(clubDay()) },
});
const p1 = mk('p1','Даниил Примеров','U10-A',17);
const p2 = mk('p2','Александр ДлиннаяФамилияПримеров','U9-B',25);
function seed() {
  fake.db.players=[p1,p2];
  fake.db.player_guardians=[p1,p2].map(player=>({ player_id:player.id,user_id:'u',consent_revoked_at:null,players:player }));
  fake.rpc.parent_match_totals=()=>[{player_id:p1.id,played:12,goals:5},{player_id:p2.id,played:3,goals:0}];
  fake.rpc.points_series_info=()=>({ current:4,record:8,next_threshold:'6',next_bonus:'1',remaining:2 });
  fake.rpc.player_photo_get=({p})=>({ photo:p==='p1'?'test-synthetic-image':null, can_edit:true });
}
describe('#1478 полноширинная карточка главной', () => {
  it.each(['parent', 'child'])('slow profile and photo show a full-size placeholder rather than a partial card (%s)', async role => {
    seed();
    const profile = fake.hold('players');
    let releasePhoto!: (v: unknown) => void;
    fake.rpc.player_photo_get = ({ p }) => p === p1.id
      ? new Promise(resolve => { releasePhoto = resolve; }) : { photo: null };
    const { container } = render(role === 'parent' ? <Home/> :
      <ChildHome player={{id:p1.id,name:p1.full_name,group:p1.groups.name}}/>);
    expect(container.querySelector('.ks-home-hero-skeleton')).toBeInTheDocument();
    await waitFor(() => expect(fake.holds.players).toHaveLength(0));
    expect(screen.queryByRole('button', { name: 'Карточка игрока: '+p1.full_name })).toBeNull();
    expect(screen.queryByText('17')).toBeNull();
    await act(async () => profile.release());
    await waitFor(() => expect(releasePhoto).toBeDefined());
    expect(container.querySelector('.ks-home-hero-skeleton')).toBeInTheDocument();
    expect(screen.queryByText('17')).toBeNull();
    await act(async () => releasePhoto({ photo: null }));
    expect(await screen.findByRole('button', { name: 'Карточка игрока: '+p1.full_name })).toBeVisible();
    expect(screen.getByText('17')).toBeVisible();
    expect(screen.getAllByText('2016 г.р.')[0]).toBeVisible();
  });

  it('waits for the club brand and image readiness before revealing the complete card', async () => {
    seed();
    resetClubProfileCache();
    let releaseBrand!: (value: unknown) => void;
    fake.rpc.club_profile = () => new Promise(resolve => { releaseBrand = resolve; });
    const { container } = render(<ChildHome player={{id:p1.id,name:p1.full_name,group:p1.groups.name}}/>);
    await waitFor(() => expect(container.querySelector('.ks-home-hero-photo')).toBeInTheDocument());
    expect(screen.queryByText('17')).toBeNull();
    fireEvent.load(container.querySelector('.ks-home-hero-photo')!);
    expect(screen.queryByText('17')).toBeNull();
    await waitFor(() => expect(releaseBrand).toBeDefined());
    await act(async () => releaseBrand([KICKSTART_ROW]));
    expect(await screen.findByText('17')).toBeVisible();
    expect(screen.getByText('KICKSTART')).toBeVisible();
    expect(container.querySelector('.ks-home-hero-skeleton')).toBeNull();
  });

  it('a slow optional photo cannot keep the home card unavailable indefinitely', async () => {
    seed();
    fake.rpc.player_photo_get = () => new Promise(() => {});
    vi.useFakeTimers();
    try {
      const { container } = render(<ChildHome player={{id:p1.id,name:p1.full_name,group:p1.groups.name}}/>);
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(container.querySelector('.ks-home-hero-skeleton')).toBeInTheDocument();
      expect(screen.queryByText('17')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(screen.getByText('17')).toBeVisible();
      expect(container.querySelector('.ks-home-hero-photo')).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('a stuck club passport eventually shows the player without a made-up brand', async () => {
    seed();
    resetClubProfileCache();
    fake.rpc.club_profile = () => new Promise(() => {});
    fake.rpc.player_photo_get = () => ({ photo: null });
    vi.useFakeTimers();
    try {
      const { container } = render(<ChildHome player={{id:p1.id,name:p1.full_name,group:p1.groups.name}}/>);
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(container.querySelector('.ks-home-hero-skeleton')).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(screen.getByText('17')).toBeVisible();
      expect(screen.queryByText('KICKSTART')).toBeNull();
      expect(screen.getByRole('button',{name:'Профиль игрока: '+p1.full_name})).toBeVisible();
    } finally { vi.useRealTimers(); }
  });

  it('the first broken image reveals the complete card with a silhouette', async () => {
    seed();
    const { container } = render(<ChildHome player={{id:p1.id,name:p1.full_name,group:p1.groups.name}}/>);
    await waitFor(() => expect(container.querySelector('.ks-home-hero-photo')).toBeInTheDocument());
    expect(screen.queryByText('17')).toBeNull();
    fireEvent.error(container.querySelector('.ks-home-hero-photo')!);
    expect(await screen.findByText('17')).toBeVisible();
    expect(container.querySelector('.ks-home-hero-photo')).toBeNull();
  });

  it('a failed detail read ends loading and keeps the linked player fallback', async () => {
    seed();
    const profile = fake.hold('players');
    const { container } = render(<Home/>);
    await waitFor(() => expect(fake.holds.players).toHaveLength(0));
    await act(async () => profile.release({ error: { message: 'offline' } }));
    expect(await screen.findByRole('button', {name:'Карточка игрока: '+p1.full_name})).toBeVisible();
    expect(container.querySelector('.ks-home-hero-skeleton')).toBeNull();
    expect(screen.queryByText('17')).toBeNull();
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(0);
  });

  it('отдельные карточки нескольких детей, текущий номер, видимость полей/фото; запрос фото только при включенной опции', async () => {
    seed();
    saveCardOpts('p2',{...defaultCardOpts,theme:'premium',number:false,position:false,year:false,group:false,photo:false});
    const from = vi.spyOn(supabase, 'from');
    const {rerender}=render(<Home/>);
    const waitingPhoto = await waitFor(() => { const img = document.querySelector('img.ks-home-hero-photo'); expect(img).toBeInTheDocument(); return img!; });
    expect(screen.queryByText('17')).toBeNull();
    fireEvent.load(waitingPhoto);
    await waitFor(()=>expect(within(screen.getByRole('region',{name:p1.full_name})).getByText('17')).toBeInTheDocument());
    const one=screen.getByRole('region',{name:p1.full_name}),two=screen.getByRole('region',{name:p2.full_name});
    expect(within(one).getByText('U10-A')).toBeVisible(); expect(within(one).getByText('Нападающий')).toBeVisible();
    expect(within(one).getByText('2016 г.р.')).toBeVisible();
    expect(within(two).queryByText('25')).toBeNull();expect(within(two).queryByText('Нападающий')).toBeNull();
    expect(within(two).queryByText('U9-B')).toBeNull();expect(within(two).queryByText('2016 г.р.')).toBeNull();
    await waitFor(()=>expect(one.querySelector('img.ks-home-hero-photo')).toBeInTheDocument());
    expect(two.querySelector('img.ks-home-hero-photo')).toBeNull();
    expect(two.querySelector('.ks-home-hero')).toHaveAttribute('data-card-theme','premium');
    // Ф2.12: номер уходит вниз только на карточке с фото
    expect(one.querySelector('[data-photo]') ?? one.closest('[data-photo]')).not.toBeNull();
    expect(two.querySelector('[data-photo]') ?? two.closest('[data-photo]')).toBeNull();
    fireEvent.error(one.querySelector('img.ks-home-hero-photo')!);
    expect(one.querySelector('[data-photo]') ?? one.closest('[data-photo]')).toBeNull();
    expect(one.querySelector('img.ks-home-hero-photo')).toBeNull();
    rerender(<Home/>);
    expect(fake.rpcCalls('player_photo_get')).toEqual([{p:'p1'}]);
    expect(from.mock.calls.filter(args=>args[0]==='players')).toHaveLength(1);
    expect(within(one).getByText('Сыгранные матчи').nextElementSibling).toHaveTextContent('12');
    expect(within(two).getByText('Голы').nextElementSibling).toHaveTextContent('0');
  });

  it('при неполных полях и сбое фото остается имя, группа, статистика и серия', async () => {
    seed();
    fake.db.players=[{id:p1.id,full_name:p1.full_name,groups:p1.groups,birth_date:null,player_profiles:null}];
    fake.rpc.player_photo_get=()=>({error:{message:'photo unavailable'}});
    render(<Home/>);
    const one=await screen.findByRole('region',{name:p1.full_name});
    expect(await within(one).findByText(p1.full_name)).toBeVisible();
    expect(within(one).getByText('U10-A')).toBeVisible();
    await waitFor(()=>expect(fake.rpcCalls('player_photo_get')).toEqual([{p:'p1'}]));
    expect(one.querySelector('.ks-home-hero-photo')).toBeNull();
    expect(within(one).queryByText('17')).toBeNull();
    expect(await within(one).findByText('Еще 2 до бонуса')).toBeVisible();
  });

  it('нажатие открывает существующую портретную карточку и Назад возвращает к главным карточкам без повторного фонового запроса', async () => {
    seed();
    fake.rpc.player_photo_get=()=>({photo:null,can_edit:true});
    vi.spyOn(card,'renderCardPng').mockResolvedValue(new Blob(['synthetic'],{type:'image/png'}));
    vi.stubGlobal('URL',Object.assign(URL,{createObjectURL:vi.fn(()=> 'blob:synthetic-card'),revokeObjectURL:vi.fn()}));
    render(<Home/>);
    await waitFor(()=>expect(within(screen.getByRole('region',{name:p1.full_name})).getByText('17')).toBeVisible());
    await waitFor(()=>expect(fake.rpcCalls('player_photo_get')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button',{name:'Карточка игрока: '+p1.full_name}));
    expect(await screen.findByText('Что показывать')).toBeVisible();
    expect(await screen.findByRole('img',{name:/Карточка игрока: Даниил Примеров/})).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox',{name:'Номер'}));
    fireEvent.click(screen.getByRole('button',{name:'Назад'}));
    expect(await screen.findByRole('heading',{name:'Мои дети'})).toBeVisible();
    expect(within(screen.getByRole('region',{name:p1.full_name})).queryByText('17')).toBeNull();
    expect(within(screen.getByRole('region',{name:p2.full_name})).getByText('25')).toBeVisible();
    expect(fake.rpcCalls('player_photo_get')).toEqual([{p:p1.id},{p:p2.id},{p:p1.id}]);
  });


  it.each(['parent','child'])('из профиля видимость и свежий результат фото возвращаются на главную (%s)', async role => {
    seed();
    let photo = 'synthetic-before';
    fake.rpc.player_photo_get = ({p}) => ({photo:p===p1.id?photo:null,can_edit:role==='parent'});
    fake.rpc.player_photo_remove = () => { photo=''; return null; };
    fake.rpc.player_training_history = () => [];
    vi.spyOn(card,'renderCardPng').mockResolvedValue(new Blob(['synthetic'],{type:'image/png'}));
    vi.stubGlobal('URL',Object.assign(URL,{createObjectURL:vi.fn(()=> 'blob:synthetic-card'),revokeObjectURL:vi.fn()}));
    const {container}=render(role==='parent'?<Home/>:<ChildHome player={{id:p1.id,name:p1.full_name,group:p1.groups.name}}/>);
    await waitFor(()=>expect(container.querySelector('.ks-home-hero-photo')).toHaveAttribute('src','data:image/jpeg;base64,synthetic-before'));
    fireEvent.load(container.querySelector('.ks-home-hero-photo')!);
    fireEvent.click(await screen.findByRole('button',{name:'Профиль игрока: '+p1.full_name}));
    if(role==='child') photo='synthetic-after'; // ordinary fresh read after a photo update, not editing as a child
    fireEvent.click(await screen.findByRole('button',{name:'Карточка игрока'}));
    expect(await screen.findByText('Что показывать')).toBeVisible();
    await screen.findByRole('img',{name:/Карточка игрока: Даниил Примеров/});
    fireEvent.click(screen.getByRole('checkbox',{name:'Номер'}));
    if(role==='parent') {
      fireEvent.click(await screen.findByRole('button',{name:'Удалить фото'}));
      await screen.findByRole('button',{name:'Добавить фото'});
    }
    fireEvent.click(screen.getByRole('button',{name:'Назад'})); // first back to player profile
    expect(await screen.findByRole('button',{name:'Карточка игрока'})).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Назад'})); // then home
    if (role==='child') { await waitFor(()=>expect(container.querySelector('.ks-home-hero-photo')).toHaveAttribute('src','data:image/jpeg;base64,synthetic-after')); fireEvent.load(container.querySelector('.ks-home-hero-photo')!); }
    expect(await screen.findByRole('button',{name:'Профиль игрока: '+p1.full_name})).toBeVisible();
    expect(container.querySelector('.ks-home-hero-number')?.textContent).not.toBe('17');
    if(role==='parent') {
      expect(container.querySelector('.ks-home-hero-photo')).toBeNull();
      expect(fake.rpcCalls('player_photo_remove')).toEqual([{p:p1.id}]);
    } else {
      expect(container.querySelector('.ks-home-hero-photo')).toHaveAttribute('src','data:image/jpeg;base64,synthetic-after');
      expect(fake.rpcCalls('player_photo_remove')).toHaveLength(0);
    }
    // One read per screen: home, profile header, existing card editor, returned profile header.
    // Returning home still uses the existing callback, not a fifth background read.
    expect(fake.rpcCalls('player_photo_get').filter(a=>a.p===p1.id)).toHaveLength(4);
  });

  it('Ф3.11: фон убран: на главной игрок без фона; без контура или при его сбое обычное фото', async () => {
    seed();
    const jpeg='data:image/jpeg;base64,test-synthetic-image', png='data:image/png;base64,cut';
    vi.spyOn(photoCut,'cutPhoto').mockImplementation(async (_p,m)=>m?png:null);
    for (const [answer,src] of [[()=>({mask:'MASK',rev:'r'}),png],[()=>({mask:null,rev:'r'}),jpeg],[()=>({error:{message:'сбой'}}),jpeg]] as const) {
      fake.rpc.player_photo_mask_get=answer;
      const {container,unmount}=render(<Home/>);
      await waitFor(()=>expect(container.querySelector('.ks-home-hero-photo')).toHaveAttribute('src',src));
      fireEvent.load(container.querySelector('.ks-home-hero-photo')!);
      await waitFor(()=>expect(container.querySelector('.ks-home-hero[data-photo]')).not.toBeNull());
      expect(container.querySelector('.ks-home-hero[data-cut]')!==null).toBe(src===png);
      unmount();
    }
  });

  it('детский обзор использует собственное расписание, сохраняет серию и перевод полей', async () => {
    seed(); setLangForTests('en');
    try {
      fake.rpc.child_calendar=({p_from})=>[
        {event_id:'m',event_type:'match',event_date:p_from,event_time:'11:00',event_status:'invited',title:'Demo match',location:null},
        {event_id:'x',event_type:'training',event_date:p_from,event_time:'17:00',event_status:'cancelled',title:'Cancelled',location:null},
      ];
      let store!: ReturnType<typeof useNavStore>;
      function Probe(){store=useNavStore();return null;}
      render(<><Probe/><ChildHome player={{id:p1.id,name:p1.full_name,group:p1.groups.name}}/></>);
      expect(await screen.findByText('Demo match')).toBeVisible();
      expect(screen.queryByText('Cancelled')).toBeNull();
      expect(fake.rpcCalls('child_calendar')).toEqual([{p_from:expect.any(String),p_to:expect.any(String)}]);
      expect(fake.rpcCalls('parent_calendar')).toHaveLength(0);
      expect(screen.queryByRole('combobox')).toBeNull();expect(screen.queryByRole('button',{name:'Booking'})).toBeNull();expect(screen.queryByRole('button',{name:'Payments'})).toBeNull();
      const img = await waitFor(() => { const img = document.querySelector('img.ks-home-hero-photo'); expect(img).toBeInTheDocument(); return img!; });
      fireEvent.load(img);
      expect(await screen.findByText('Born 2016')).toBeVisible();
      expect(screen.getByRole('button',{name:'Player card: '+p1.full_name})).toBeVisible();
      expect(screen.getByText(/Forward/)).toBeVisible();
      store.setUi('schedule',0,'childcal.tab','groups');
      fireEvent.click(screen.getByRole('button',{name:'Calendar'}));
      expect(store.getActive()).toBe('schedule');
      expect(store.getUi('schedule',0,'childcal.tab')).toBe('calendar');
    } finally { setLangForTests(null); }
  });
});
