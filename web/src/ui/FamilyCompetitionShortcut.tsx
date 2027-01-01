import { useEffect,useRef,useState } from 'react';
import { dirtyGuard,useNavStore } from '../nav';
import { supabase } from '../lib/supabase';
import { loadFamilyInvites,pendingFamilyAnswer,type FamilyCompetition } from '../lib/familyCompetition0478';
import { tr } from '../i18n';
import { ListRow,Pill } from './components';

const rpc=(name:string,args?:Record<string,unknown>)=>supabase.rpc(name,args);

/** Список приглашений одного ребенка во вкладке «Матчи»; «Назад» вернет туда, откуда открыли. */
export function openFamilyInvites(store:ReturnType<typeof useNavStore>,player:string,from:true|'schedule'){
 store.backToRoot('matches');
 // In-memory fields only; existing invitation feed always re-reads its authorized rows.
 store.setUi('matches',0,'pm.competitionPlayer',player);
 store.setUi('matches',0,'pm.competitionFromHome',from);
 store.setUi('matches',0,'pm.competitionInvites',true);
 store.selectRoot('matches');
}

/** The player is selected exclusively from the parent's server-authorized children. */
export function FamilyCompetitionShortcut({player}:{player:string}){
 const store=useNavStore();
 const [attempt,retry]=useState(0);
 const [result,setResult]=useState<{player:string;rows:FamilyCompetition[];failed:boolean;attempt:number}|null>(null);
 const generation=useRef(0);
 useEffect(()=>{
   const current=++generation.current;
   void loadFamilyInvites(rpc).then(rows=>{
     if(current===generation.current)setResult({player,rows:rows.filter(r=>r.player_id===player),failed:false,attempt});
   },()=>{
     if(current===generation.current)setResult({player,rows:[],failed:true,attempt});
   });
   return ()=>{generation.current++;};
 },[player,attempt]);
 const active=result?.player===player&&result.attempt===attempt?result:null;
 if(!active)return null;
 if(active.failed)return <div role="alert" className="ks-card">
   <p>{tr('Не удалось загрузить приглашения на соревнования')}</p>
   <button type="button" className="ks-btn secondary" onClick={()=>retry(n=>n+1)}>{tr('Повторить')}</button>
 </div>;
 if(!active.rows.length)return null;
 const pending=active.rows.filter(pendingFamilyAnswer).length;
 const open=()=>{const current=generation.current;dirtyGuard.leave(()=>{
   if(current===generation.current)openFamilyInvites(store,player,true);
 });};
 return <ListRow icon="trophy" title={tr('Приглашения на соревнования')}
   end={pending>0?<Pill tone="warning">{tr('Ждем ответа')}: {pending}</Pill>:undefined} onClick={open}/>;
}
