import {act,render,screen,fireEvent,waitFor,within} from '@testing-library/react';
import {it,vi,expect,afterEach} from 'vitest';
import AdminCompetitionMatches from './AdminCompetitionMatches';
import {resetDetachedNav} from '../nav';
import {backStack} from '../nav/backStack';
const {rpc}=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock('../lib/supabase',()=>({supabase:{rpc}}));
vi.mock('./CoachMatches',()=>({default:()=> <div>Existing matches</div>}));
vi.mock('./Events',()=>({eventTitle:(e:{name:string})=>e.name}));
const c={competition_id:'synthetic-competition',name:'Demo Cup',revision:1,terms_token:'v1',state:'draft',kind:'cup',starts_on:'2027-01-02',ends_on:null,starts_time:null,tournament_id:null,place:'Demo field',terms:null,fee:null,answer_until:null,deadline:'2027-01-01T10:00:00Z',invites:[]};
const child={player_id:'synthetic-child',full_name:'Demo Child',group_name:'Demo Group',has_family:true};
afterEach(()=>{rpc.mockReset();resetDetachedNav();});
const click=async(name:string)=>fireEvent.click(await screen.findByRole('button',{name}));
it('Coach cannot enter organizer screen',()=>{render(<AdminCompetitionMatches admin={false}><div>Existing matches</div></AdminCompetitionMatches>);expect(screen.queryByText('Приглашения на соревнования')).toBeNull();});
it('Admin saves draft, saves chosen children, reads canonical revision and only on separate confirmation publishes',async()=>{
 let saved=false,selected=false,published=false;
 rpc.mockImplementation(async(name:string)=>({data:name==='competition_list'?(saved?[c]:[]):name==='competition_candidates'?[child]:name==='event_list'?[]:name==='competition_save'?(saved=true,{revision:1}):name==='competition_invites_set'?(selected=true,{revision:2}):name==='competition_publish'?(published=true,{revision:3}):name==='competition_get'?{...c,revision:selected?2:1,terms_token:'canonical-token',state:published?'open':'draft',invites:selected?[{...child,status:'active',answer_state:'waiting'}]:[]}:null}));
 render(<AdminCompetitionMatches admin><div>Existing matches</div></AdminCompetitionMatches>);await click('Приглашения на соревнования');await waitFor(()=>expect(screen.getByRole('button',{name:'Новое приглашение'})).not.toBeDisabled());await click('Новое приглашение');
 fireEvent.change(screen.getByLabelText('Название'),{target:{value:'Demo Cup'}});await click('Сохранить черновик');fireEvent.click(await screen.findByRole('checkbox',{name:/Demo Child/}));await click('Предпросмотр приглашений');await screen.findByRole('button',{name:'Опубликовать приглашения'});expect(published).toBe(false);expect(screen.getByText(/включены сообщения о соревнованиях/)).toBeInTheDocument();await click('Опубликовать приглашения');await waitFor(()=>expect(published).toBe(true));expect(rpc).toHaveBeenCalledWith('competition_publish',{p_id:c.competition_id,p_revision:2,p_terms_token:'canonical-token'});
});
it('conflicting publish does not replay write or claim success',async()=>{
 rpc.mockImplementation(async(name:string)=> name==='competition_publish'?{error:{code:'40001',message:'conflict'}}:{data:name==='competition_list'?[c]:name==='competition_candidates'?[child]:name==='event_list'?[]:name==='competition_get'?{...c,invites:[{...child,status:'active',answer_state:'waiting'}]}:{revision:1}});
 render(<AdminCompetitionMatches admin><div>Existing matches</div></AdminCompetitionMatches>);await click('Приглашения на соревнования');fireEvent.click(await screen.findByRole('button',{name:/Demo Cup/}));await click('Предпросмотр приглашений');await click('Опубликовать приглашения');await screen.findByRole('alert');await click('Повторить');await screen.findByRole('button',{name:'Предпросмотр приглашений'});expect(rpc.mock.calls.filter(c=>c[0]==='competition_publish')).toHaveLength(1);
});
it('deterministic validation leaves a new draft editable with same UUID and null revision',async()=>{
 let writes=0, id:string|undefined;
 rpc.mockImplementation(async(name:string,args:any)=>{
   if(name==='competition_save'){writes++;if(writes===1){id=args.p_id;return {error:{code:'22023',message:'bad details'}};}expect(args.p_id).toBe(id);expect(args.p_revision).toBeNull();expect(args.p_details.name).toBe('Corrected Cup');return {data:{revision:1}};}
   return {data:name==='competition_list'?[]:name==='competition_candidates'?[child]:name==='event_list'?[]:name==='competition_get'?{...c,competition_id:id,name:'Corrected Cup'}:null};
 });
 render(<AdminCompetitionMatches admin><div>Existing matches</div></AdminCompetitionMatches>);await click('Приглашения на соревнования');await waitFor(()=>expect(screen.getByRole('button',{name:'Новое приглашение'})).not.toBeDisabled());await click('Новое приглашение');await click('Сохранить черновик');
 await screen.findByText('Проверьте поля приглашения и сохраните снова.');expect(rpc.mock.calls.some(x=>x[0]==='competition_get')).toBe(false);
 fireEvent.change(screen.getByLabelText('Название'),{target:{value:'Corrected Cup'}});await click('Сохранить черновик');await screen.findByText('Corrected Cup');expect(writes).toBe(2);
});
it('unknown new draft outcome requires a read and absent list before manual retry with identical UUID',async()=>{
 let writes=0, id:string|undefined;
 rpc.mockImplementation(async(name:string,args:any)=>{
   if(name==='competition_save'){writes++;if(writes===1){id=args.p_id;throw new Error('transport loss');}expect(args.p_id).toBe(id);expect(args.p_revision).toBeNull();return {data:{revision:1}};}
   if(name==='competition_get'&&writes===1)return {error:{code:'P0002',message:'competition not found'}};
   return {data:name==='competition_list'?[]:name==='competition_candidates'?[child]:name==='event_list'?[]:name==='competition_get'?{...c,competition_id:id}:null};
 });
 render(<AdminCompetitionMatches admin><div>Existing matches</div></AdminCompetitionMatches>);await click('Приглашения на соревнования');await waitFor(()=>expect(screen.getByRole('button',{name:'Новое приглашение'})).not.toBeDisabled());await click('Новое приглашение');fireEvent.change(screen.getByLabelText('Название'),{target:{value:'Demo Cup'}});await click('Сохранить черновик');
 await screen.findByRole('alert');expect(screen.getByRole('button',{name:'Сохранить черновик'})).toBeDisabled();await click('Повторить');await waitFor(()=>expect(screen.getByRole('button',{name:'Сохранить черновик'})).not.toBeDisabled());expect(writes).toBe(1);await click('Сохранить черновик');await screen.findByRole('heading',{name:'Demo Cup'});expect(writes).toBe(2);
});
it('administrator can remove an invited inactive child absent from candidates without losing active selections',async()=>{
 const inactive={...child,player_id:'inactive-child',full_name:'Inactive Child',player_status:'inactive',status:'active',answer_state:'waiting'};
 const active={...child,status:'active',answer_state:'yes',player_status:'active'};
 rpc.mockImplementation(async(name:string)=>({data:name==='competition_list'?[c]:name==='competition_candidates'?[child]:name==='event_list'?[]:name==='competition_get'?{...c,invites:[inactive,active]}:{revision:1}}));
 render(<AdminCompetitionMatches admin><div>Existing matches</div></AdminCompetitionMatches>);await click('Приглашения на соревнования');fireEvent.click(await screen.findByRole('button',{name:/Demo Cup/}));const old=await screen.findByRole('checkbox',{name:/Inactive Child/});expect(old).toBeChecked();fireEvent.click(old);await click('Предпросмотр приглашений');expect(rpc).toHaveBeenCalledWith('competition_invites_set',{p_id:c.competition_id,p_revision:1,p_players:[child.player_id]});
});
it('unknown save which actually succeeded recovers existing row without replaying write',async()=>{
 let writes=0,id:string|undefined;
 rpc.mockImplementation(async(name:string,args:any)=>{
   if(name==='competition_save'){writes++;id=args.p_id;throw new Error('transport loss');}
   return {data:name==='competition_list'?[]:name==='competition_candidates'?[child]:name==='event_list'?[]:name==='competition_get'?{...c,competition_id:id}:null};
 });
 render(<AdminCompetitionMatches admin><div>Existing matches</div></AdminCompetitionMatches>);await click('Приглашения на соревнования');await waitFor(()=>expect(screen.getByRole('button',{name:'Новое приглашение'})).not.toBeDisabled());await click('Новое приглашение');await click('Сохранить черновик');await screen.findByRole('alert');await click('Повторить');await screen.findByRole('heading',{name:'Demo Cup'});expect(writes).toBe(1);
});

it.each([['55000','reconfirm required',true],['55000','deadline passed',false],['22023','reconfirm required',false]])('only exact 0478 reconfirm error authorizes a second save: %s %s',async(code,message,reconfirm)=>{
 const card={...c,state:'open'};
 let saves=0;
 rpc.mockImplementation(async(name:string,args:any)=>{
   if(name==='competition_save'){saves++;if(saves===1){expect(args.p_confirm).toBe(false);return {error:{code,message}};}expect(args.p_confirm).toBe(true);return {data:{revision:2}};}
   return {data:name==='competition_list'?[card]:name==='competition_candidates'?[child]:name==='event_list'?[]:name==='competition_get'?card:null};
 });
 render(<AdminCompetitionMatches admin><div>Existing matches</div></AdminCompetitionMatches>);
 await click('Приглашения на соревнования');fireEvent.click(await screen.findByRole('button',{name:/Demo Cup/}));await click('Изменить условия');
 fireEvent.change(screen.getByLabelText('Место'),{target:{value:'Updated synthetic pitch'}});await click('Сохранить изменения');
 await screen.findByRole('alert');expect(saves).toBe(1);
 if(reconfirm){
   expect(screen.getByLabelText('Место')).toHaveValue('Updated synthetic pitch');
   await click('Подтвердить');await waitFor(()=>expect(saves).toBe(2));
 }else{expect(screen.queryByRole('button',{name:'Подтвердить'})).toBeNull();expect(saves).toBe(1);}
});

it.each([0,1,2])('shows tournament choice only when eligible events exist (%s)', async count=>{
 const eligible=Array.from({length:count},(_,i)=>({id:'t'+i,name:'Demo Tournament '+i,team:'U9',kind:'cup',status:'active'}));
 rpc.mockImplementation(async(name:string)=>({data:name==='competition_list'?[]:name==='competition_candidates'?[]:name==='event_list'?[...eligible,{id:'finished',name:'Finished',team:'U9',kind:'cup',status:'finished'},{id:'cancelled',name:'Cancelled',team:'U9',kind:'cup',status:'cancelled'}]:null}));
 render(<AdminCompetitionMatches admin><div>Existing matches</div></AdminCompetitionMatches>);await click('Приглашения на соревнования');await waitFor(()=>expect(screen.getByRole('button',{name:'Новое приглашение'})).not.toBeDisabled());await click('Новое приглашение');
 if(count===0)expect(screen.queryByLabelText('Турнир')).toBeNull();
 else{const select=screen.getByLabelText('Турнир');expect(within(select).getAllByRole('option')).toHaveLength(count+1);expect(select).toHaveValue('');fireEvent.change(select,{target:{value:'t0'}});expect(select).toHaveValue('t0');}
 expect(rpc.mock.calls.filter(c=>c[0]==='competition_save')).toHaveLength(0);
});
it('tournament load failure is not an empty eligible list or permission to create',async()=>{
 rpc.mockImplementation(async(name:string)=>name==='event_list'?{error:{message:'synthetic read problem'}}:{data:[]});
 render(<AdminCompetitionMatches admin><div>Existing matches</div></AdminCompetitionMatches>);await click('Приглашения на соревнования');await screen.findByRole('alert');expect(screen.getByRole('button',{name:'Новое приглашение'})).toBeDisabled();expect(screen.queryByText('Пока нет приглашений')).toBeNull();
});

it('shared Back handler does not discard busy or uncertain save; recovery then permits one step',async()=>{
 let finish:(r:unknown)=>void=()=>{},writes=0;
 rpc.mockImplementation(async(name:string)=>{
   if(name==='competition_save'){writes++;return new Promise(resolve=>{finish=resolve;});}
   if(name==='competition_get')return {error:{code:'P0002',message:'competition not found'}};
   return {data:[]};
 });
 render(<AdminCompetitionMatches admin><div>Existing matches</div></AdminCompetitionMatches>);
 await click('Приглашения на соревнования');await waitFor(()=>expect(screen.getByRole('button',{name:'Новое приглашение'})).not.toBeDisabled());await click('Новое приглашение');await click('Сохранить черновик');
 act(()=>{backStack().invoke();});expect(screen.getByRole('heading',{name:'Новое приглашение'})).toBeInTheDocument();
 await act(async()=>finish({error:{message:'network uncertain'}}));await screen.findByRole('alert');
 act(()=>{backStack().invoke();});expect(screen.getByRole('heading',{name:'Новое приглашение'})).toBeInTheDocument();
 await click('Повторить');await waitFor(()=>expect(screen.getByRole('button',{name:'Сохранить черновик'})).not.toBeDisabled());
 act(()=>{backStack().invoke();});await screen.findByRole('button',{name:'Новое приглашение'});expect(writes).toBe(1);
});
