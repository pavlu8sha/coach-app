import { fireEvent,render,screen,within } from '@testing-library/react';
import { describe,it,expect } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
const matches=async()=>fireEvent.click(within(await screen.findByRole('navigation',{name:'Разделы'})).getByRole('button',{name:'Матчи'}));
const entry='Приглашения на соревнования';
describe('competition invitations use the existing real parent mode only',()=>{
  it('coach with an actual family switches to parent mode and can read invitations',async()=>{
    localStorage.removeItem('ks.parentMode');
    fake.db.users=[{id:'u',is_admin:false,chosen_role:'coach'}];
    fake.db.coach_groups=[{user_id:'u',groups:{id:'g1',name:'Demo Group'}}];
    fake.db.groups=[{id:'g1',name:'Demo Group'}];
    fake.db.player_guardians=[{user_id:'u',player_id:'p1',consent_revoked_at:null,players:{id:'p1',full_name:'Demo Child'}}];
    fake.rpc.my_competition_invitations=()=>[];
    render(<App/>);
    fireEvent.click(await screen.findByRole('button',{name:'Кабинет родителя'}));
    await matches();fireEvent.click(await screen.findByRole('button',{name:entry}));
    await screen.findByText('Пока нет приглашений');
    expect(fake.rpcCalls('my_competition_invitations').length).toBeGreaterThan(0);
    expect(fake.rpcCalls('competition_answer')).toHaveLength(0);
  });
  it('admin parent preview does not mount an invitation entry or call its RPC',async()=>{
    fake.db.users=[{id:'u',is_admin:true,chosen_role:null,club_id:'c1'}];
    render(<App/>);
    fireEvent.click(within(await screen.findByRole('navigation',{name:'Разделы'})).getByRole('button',{name:'Еще'}));
    fireEvent.click(await screen.findByRole('button',{name:/Родитель.*Экраны родителя без привязанных детей/}));
    await matches();
    await screen.findByRole('heading',{name:'Матчи'});
    expect(screen.queryByRole('button',{name:entry})).toBeNull();
    expect(fake.rpcCalls('my_competition_invitations')).toHaveLength(0);
    expect(fake.rpcCalls('competition_answer')).toHaveLength(0);
  });
  it('linked child opens existing matches without family invitations',async()=>{
    fake.db.users=[{id:'u',is_admin:false,chosen_role:'child'}];
    fake.db.child_links=[{user_id:'u',player_id:'own',players:{id:'own',full_name:'Synthetic Child',groups:{name:'U9'}}}];
    render(<App/>);
    await matches();
    await screen.findByRole('heading',{name:'Матчи'});
    expect(screen.queryByRole('button',{name:entry})).toBeNull();
    expect(fake.rpcCalls('my_competition_invitations')).toHaveLength(0);
    expect(fake.rpcCalls('competition_answer')).toHaveLength(0);
  });
  it('real admin matches navigation opens the invitation organizer',async()=>{
    fake.db.users=[{id:'u',is_admin:true,chosen_role:null,club_id:'c1'}];
    fake.rpc.competition_list=()=>[];
    fake.rpc.competition_candidates=()=>[];
    fake.rpc.event_list=()=>[];
    render(<App/>);await matches();
    fireEvent.click(await screen.findByRole('button',{name:entry}));
    await screen.findByRole('button',{name:'Новое приглашение'});
    expect(fake.rpcCalls('competition_list').length).toBeGreaterThan(0);
    expect(fake.rpcCalls('competition_publish')).toHaveLength(0);
  });
  it('coach matches stays unchanged without invitation organizer',async()=>{
    fake.db.users=[{id:'u',is_admin:false,chosen_role:'coach'}];
    fake.db.coach_groups=[{user_id:'u',groups:{id:'g1',name:'Demo Group'}}];
    fake.db.groups=[{id:'g1',name:'Demo Group'}];
    render(<App/>);await matches();
    await screen.findByRole('heading',{name:'Матчи'});
    expect(screen.queryByRole('button',{name:entry})).toBeNull();
    expect(fake.rpcCalls('competition_list')).toHaveLength(0);
  });

});
describe('administrator nested match forms never expose organizer entry',()=>{
  it.each([false,true])('keeps typed opponent while nested (via More=%s)',async viaMore=>{
    fake.db.users=[{id:'u',is_admin:true,chosen_role:null,club_id:'c1'}];
    fake.db.groups=[{id:'g1',name:'U9'}];
    fake.db.club_settings=[{club_id:'c1',key:'admin_menu',scope:'',value:JSON.stringify({bar:['sessions','players','money',...(viaMore?[]:['cmatches'])]})}];
    fake.rpc.event_list=()=>[];
    fake.rpc.competition_list=()=>[];
    fake.rpc.competition_candidates=()=>[];
    render(<App/>);
    const bar=within(await screen.findByRole('navigation',{name:'Разделы'}));
    if(viaMore){
      fireEvent.click(bar.getByRole('button',{name:'Еще'}));
      fireEvent.click(await screen.findByRole('button',{name:/Матчи.*События, матчи, составы и взносы/}));
    }else fireEvent.click(await bar.findByRole('button',{name:'Матчи'}));
    expect(await screen.findByRole('button',{name:entry})).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button',{name:'+ Матч'}));
    fireEvent.click(await screen.findByRole('button',{name:'Создать матч'}));
    await screen.findByRole('heading',{name:'Новый матч'});
    const opponent=await screen.findByLabelText('Соперник');
    fireEvent.change(opponent,{target:{value:'Synthetic unsaved opponent'}});
    expect(screen.queryByRole('button',{name:entry})).toBeNull();
    expect(opponent).toHaveValue('Synthetic unsaved opponent');
    expect(fake.rpcCalls('competition_list')).toHaveLength(0);
    expect(fake.rpcCalls('competition_save')).toHaveLength(0);
    expect(fake.rpcCalls('competition_publish')).toHaveLength(0);
    expect(fake.rpcCalls('match_rsvp_create')).toHaveLength(0);
    fireEvent.click(await screen.findByRole('button',{name:'Назад'}));
    expect(await screen.findByRole('button',{name:entry})).toBeInTheDocument();
    expect(fake.rpcCalls('competition_list')).toHaveLength(0);
  });
});
