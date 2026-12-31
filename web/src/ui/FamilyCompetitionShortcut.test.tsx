import { act,fireEvent,render,screen,waitFor } from '@testing-library/react';
import { describe,it,expect } from 'vitest';
import { FamilyCompetitionShortcut } from './FamilyCompetitionShortcut';
import { fake } from '../test/fakeSupabase';
const row=(player_id:string,name:string,answer_state:string,can_answer:boolean)=>({competition_id:name,player_id,player_name:player_id,name,answer_state,can_answer,changed_fields:[]});
describe('competition shortcut reads only the selected child presentation',()=>{
 it('counts waiting/reconfirm, including empty changed_fields, and excludes stale/other children',async()=>{
   let resolveA:(rows:unknown[])=>void=()=>{},resolveB:(rows:unknown[])=>void=()=>{};
   let read=0;fake.rpc.my_competition_invitations=()=>new Promise(resolve=>{if(++read===1)resolveA=resolve;else resolveB=resolve;});
   const {rerender}=render(<FamilyCompetitionShortcut player="A"/>);
   await waitFor(()=>expect(read).toBe(1));
   rerender(<FamilyCompetitionShortcut player="B"/>);
   await waitFor(()=>expect(read).toBe(2));
   await act(async()=>resolveB([row('A','A-only','waiting',true),row('B','B1','waiting',true),row('B','B2','reconfirm',true),row('B','B3','yes',true),row('B','B4','waiting',false)]));
   await screen.findByText('Ждем ответа: 2');
   await act(async()=>resolveA([row('A','A-only','waiting',true)]));
   expect(screen.getByText('Ждем ответа: 2')).toBeInTheDocument();
   expect(fake.rpcCalls('competition_answer')).toHaveLength(0);
 });
 it('error and empty are distinct, retry cannot restore stale result after child switch',async()=>{
   let release:(rows:unknown[])=>void=()=>{};let reads=0;
   fake.rpc.my_competition_invitations=()=>{reads++;if(reads===1)return {error:{message:'synthetic'}};if(reads===2)return new Promise(resolve=>{release=resolve;});return [];};
   const {rerender}=render(<FamilyCompetitionShortcut player="A"/>);
   await screen.findByRole('alert');fireEvent.click(screen.getByRole('button',{name:'Повторить'}));
   await waitFor(()=>expect(reads).toBe(2));
   rerender(<FamilyCompetitionShortcut player="B"/>);
   await act(async()=>release([row('A','A-only','waiting',true)]));
   expect(screen.queryByRole('alert')).toBeNull();expect(screen.queryByText('Приглашения на соревнования')).toBeNull();
 });
});
