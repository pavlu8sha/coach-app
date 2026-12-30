import { render,screen,fireEvent } from '@testing-library/react';
import { it,vi,expect,afterEach } from 'vitest';
import FamilyCompetitionMatches from './FamilyCompetitionMatches';
import { resetDetachedNav } from '../nav';
const {rpc}=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock('../lib/supabase',()=>({supabase:{rpc}}));
vi.mock('./Matches',()=>({default:()=> <div>Existing matches</div>}));
const row={competition_id:'fake-c',state:'open',player_id:'fake-p',player_name:'Synthetic Child',name:'Demo Cup',starts_on:'2027-01-02',ends_on:null,starts_time:null,terms:null,place:null,fee:0,deadline:null,cancel_reason:null,answer_state:'reconfirm',last_answer:'yes',answered_at:null,changed_fields:[],can_answer:true,terms_token:'synthetic-token',rev:7};
afterEach(()=>{rpc.mockReset();resetDetachedNav();});
const click=async(label:string)=>fireEvent.click(await screen.findByRole('button',{name:label}));
it('enters from Matches and reconfirms reverted terms only by explicit choice; re-reads authoritative row',async()=>{
 rpc.mockResolvedValueOnce({data:[row]}).mockResolvedValueOnce({data:{changed:true}}).mockResolvedValueOnce({data:[{...row,rev:8,answer_state:'yes'}]});
 render(<FamilyCompetitionMatches><div>Existing matches</div></FamilyCompetitionMatches>);await click('Приглашения на соревнования');await screen.findByText('Пожалуйста, подтвердите участие заново.');
 await click('Участвуем');expect(rpc).toHaveBeenCalledTimes(1);await click('Сохранить ответ');
 await screen.findByRole('button',{name:'Участвуем'});expect(rpc.mock.calls.map(c=>c[0])).toEqual(['my_competition_invitations','competition_answer','my_competition_invitations']);
 expect(rpc.mock.calls[1][1]).toEqual({p_id:'fake-c',p_player:'fake-p',p_answer:'yes',p_terms_token:'synthetic-token',p_rev:7});
});
it('a conflict drops old confirmation; Retry only reads',async()=>{
 rpc.mockResolvedValueOnce({data:[row]}).mockResolvedValueOnce({error:{code:'40001'}}).mockResolvedValueOnce({data:[]});
 render(<FamilyCompetitionMatches><div>Existing matches</div></FamilyCompetitionMatches>);await click('Приглашения на соревнования');await click('Не участвуем');await click('Сохранить ответ');await click('Повторить');
 await screen.findByText('Пока нет приглашений');expect(rpc.mock.calls.filter(c=>c[0]==='competition_answer')).toHaveLength(1);
});
it('explains reversion with empty diff and lists fields of material changes',async()=>{
 rpc.mockResolvedValueOnce({data:[row,{...row,competition_id:'second',name:'Second Cup',changed_fields:['fee','place']}]});
 render(<FamilyCompetitionMatches><div>Existing matches</div></FamilyCompetitionMatches>);await click('Приглашения на соревнования');
 await screen.findByText('Условия изменились и вернулись к прежним. Подтвердите участие заново.');
 await screen.findByText('Изменились условия участия: Стоимость, Место');
});
