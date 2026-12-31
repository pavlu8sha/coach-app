import { act,fireEvent,render,screen,within,waitFor,cleanup } from '@testing-library/react';
import { it,expect,vi } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';

const entry='Приглашения на соревнования';
const click=async(name:string|RegExp)=>fireEvent.click(await screen.findByRole('button',{name}));
it('native Telegram Back follows admin pinned, More, and real parent invitation steps once',async()=>{
 let handler:(()=>void)|undefined;
 const button={show:vi.fn(),hide:vi.fn(),onClick:vi.fn((h:()=>void)=>{handler=h;}),offClick:vi.fn()};
 vi.stubGlobal('Telegram',{WebApp:{initData:'synthetic',ready(){},expand(){},themeParams:{},BackButton:button}});
 const back=()=>act(()=>{expect(handler).toBeDefined();handler!();});
 try{
 for(const viaMore of [false,true]){
  fake.reset();localStorage.clear();
  fake.db.users=[{id:'u',is_admin:true,chosen_role:null,club_id:'c1'}];
  fake.db.club_settings=[{club_id:'c1',key:'admin_menu',scope:'',value:JSON.stringify({bar:['sessions','players','money',...(viaMore?[]:['cmatches'])]})}];
  fake.rpc.event_list=()=>[];fake.rpc.competition_list=()=>[];fake.rpc.competition_candidates=()=>[];
  render(<App/>);const bar=within(await screen.findByRole('navigation',{name:'Разделы'}));
  if(viaMore){fireEvent.click(bar.getByRole('button',{name:'Еще'}));await click(/Матчи.*События, матчи, составы и взносы/);}
  else fireEvent.click(bar.getByRole('button',{name:'Матчи'}));
  await click(entry);await screen.findByText('Пока нет приглашений');expect(button.show).toHaveBeenCalled();
  expect(screen.queryByRole('button',{name:'Назад'})).toBeNull();
  expect(document.querySelector('.ks-back')).toBeNull();
  await click('Новое приглашение');fireEvent.change(screen.getByLabelText('Название'),{target:{value:'Unsaved name'}});
  back();await screen.findByText('Пока нет приглашений');expect(fake.rpcCalls('competition_save')).toHaveLength(0);
  back();await screen.findByRole('button',{name:entry});expect(fake.rpcCalls('competition_publish')).toHaveLength(0);
  // Re-enter on an already saved synthetic draft; preview is an explicit mocked write.
  const c={competition_id:'demo-c',name:'Demo Cup',revision:1,terms_token:'demo-token',state:'draft',kind:'cup',starts_on:'2027-01-02',ends_on:null,starts_time:null,tournament_id:null,place:'Demo field',terms:null,fee:null,answer_until:null,deadline:null,invites:[]};
  fake.rpc.competition_list=()=>[{...c,waiting:0}];
  fake.rpc.competition_get=()=>c;
  fake.rpc.competition_invites_set=()=>({revision:1});
  await click(entry);await click(/Demo Cup/);await click('Предпросмотр приглашений');await screen.findByRole('button',{name:'Опубликовать приглашения'});
  back();await screen.findByRole('button',{name:'Предпросмотр приглашений'});expect(fake.rpcCalls('competition_publish')).toHaveLength(0);
  back();await screen.findByRole('button',{name:'Новое приглашение'});
  back();await screen.findByRole('button',{name:entry});
  if(viaMore){back();await screen.findByRole('heading',{name:'Еще'});}
  cleanup();
 }
 fake.reset();localStorage.clear();fake.db.users=[{id:'u',is_admin:false,chosen_role:'parent'}];fake.rpc.my_competition_invitations=()=>[{competition_id:'demo-parent-invite',player_id:'demo-p',player_name:'Demo Child',name:'Demo Family Cup',state:'open',starts_on:'2027-01-02',ends_on:null,starts_time:null,place:'Demo field',terms:null,fee:0,deadline:null,cancel_reason:null,terms_token:'demo-token',rev:1,answer_state:'waiting',last_answer:null,answered_at:null,changed_fields:[],can_answer:true}];
 render(<App/>);fireEvent.click(within(await screen.findByRole('navigation',{name:'Разделы'})).getByRole('button',{name:'Матчи'}));
 await click(entry);await screen.findByText('Demo Family Cup');expect(screen.queryByRole('button',{name:'Назад'})).toBeNull();await click('Участвуем');await screen.findByRole('button',{name:'Сохранить ответ'});back();await screen.findByRole('button',{name:'Участвуем'});expect(screen.queryByRole('button',{name:'Сохранить ответ'})).toBeNull();back();await screen.findByRole('button',{name:entry});
 expect(button.onClick).toHaveBeenCalledTimes(1);expect(fake.rpcCalls('competition_answer')).toHaveLength(0);await waitFor(()=>expect(button.hide).toHaveBeenCalled());
 }finally{cleanup();vi.unstubAllGlobals();}
});
