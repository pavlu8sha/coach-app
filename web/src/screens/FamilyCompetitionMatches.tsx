import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import './CompetitionInvitations.css';
import { useNavState, useNavStore } from '../nav';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { clubLocal } from '../lib/clubTime';
import { currencySign } from '../lib/currency';
import { EmptyState, ListRow, SkeletonRows } from '../ui/components';
import { BackNav } from '../ui/nav';
import { loadFamilyInvites, submitFamilyAnswer, type FamilyCompetition } from '../lib/familyCompetition0478';

const rpc = (name: string, args?: Record<string,unknown>) => supabase.rpc(name,args);
const changedLabels:Record<string,string>={starts_on:'Дата',ends_on:'Дата окончания',starts_time:'Время',place:'Место',fee:'Стоимость',terms:'Условия участия'};
const key = (r: FamilyCompetition) => r.competition_id + ':' + r.player_id;

export default function FamilyCompetitionMatches({children}:{children:ReactNode|((entry:ReactNode)=>ReactNode)}) {
  const [open,setOpen]=useNavState('pm.competitionInvites',false);
  const [player,setPlayer]=useNavState('pm.competitionPlayer','');
  const [fromHome,setFromHome]=useNavState<boolean|'schedule'>('pm.competitionFromHome',false); // откуда открыли: true главная, 'schedule' календарь
  const store=useNavStore();
  const enter=()=>{setPlayer('');setFromHome(false);setOpen(true);};
  const leave=()=>{setOpen(false);setPlayer('');setFromHome(false);if(fromHome)store.selectRoot(fromHome===true?'home':fromHome);};
  const entry=open?null:<div className="ci-entry"><ListRow icon="trophy" title={tr('Приглашения на соревнования')} onClick={enter}/></div>;
  return <>{typeof children!=='function'&&entry}<div hidden={open} style={{display:open?'none':'contents'}}>{typeof children==='function'?children(entry):children}</div>
    {open&&<FamilyCompetitionFeed key={player} player={player||undefined} back={leave}/>}
  </>;
}

export function FamilyCompetitionFeed({back,player}:{back:()=>void;player?:string}) {
  const [rows,setRows]=useState<FamilyCompetition[]|null>(null),[failed,fail]=useState(false);
  const [choice,choose]=useState<{row:FamilyCompetition;answer:'yes'|'no'}|null>(null);
  const [busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false),lock=useRef(false),seq=useRef(0);
  async function load() {
    const id=++seq.current;
    setRows(null);choose(null);fail(false);
    try { const data=await loadFamilyInvites(rpc);if(id===seq.current){setRows(player?data.filter(r=>r.player_id===player):data);setUncertain(false);} }
    catch {if(id===seq.current)fail(true);}
  }
  useEffect(()=>{void load();return()=>{seq.current++;};},[]);
  async function save(){
    if(lock.current||!choice)return;
    lock.current=true;setBusy(true);const id=seq.current;
    try{const updated=await submitFamilyAnswer(rpc,choice.row,choice.answer);
      if(id===seq.current){choose(null);setRows(player?updated.filter(r=>r.player_id===player):updated);}}
    catch{if(id===seq.current){choose(null);setRows(null);fail(true);setUncertain(true);}}
    finally{lock.current=false;if(id===seq.current)setBusy(false);}
  }
  return <main className="page ci-page ci-production"><BackNav onBack={()=>{if(lock.current||uncertain)return;if(choice){choose(null);return;}back();}}/><h1>{tr('Приглашения на соревнования')}</h1>
    {failed?<div role="alert">{tr('Не удалось загрузить данные')} <button className="ks-btn secondary" onClick={()=>void load()}>{tr('Повторить')}</button></div>:rows===null?<SkeletonRows count={3}/>:rows.length===0?<EmptyState icon="trophy" title={tr('Пока нет приглашений')} text={tr('Здесь появятся приглашения от вашего клуба.')}/>:rows.map(r=><section className="ks-card ci-form" key={key(r)}><h2>{r.name}</h2><b>{r.player_name}</b>
    <p>{r.starts_on}{r.ends_on&&r.ends_on!==r.starts_on?' – '+r.ends_on:''} {r.starts_time?.slice(0,5)} · {r.place}</p><p>{r.terms}</p>
    <p>{tr('Стоимость')}: {r.fee===null?tr('Уточняется'):r.fee===0?tr('Бесплатно'):r.fee+' '+currencySign()}</p>
    {r.deadline&&<p>{tr('Срок ответа')}: {clubLocal(new Date(r.deadline)).slice(0,16).replace('T',' ')}</p>}
    <p>{r.state==='cancelled'?tr('Соревнование отменено'):r.state==='finished'?tr('Соревнование завершено'):r.answer_state==='reconfirm'?tr('Пожалуйста, подтвердите участие заново.'):r.answer_state==='yes'?tr('Участвуем'):r.answer_state==='no'?tr('Не участвуем'):tr('Ждем ответа')}</p>
    {r.answer_state==='reconfirm'&&<div className="ci-alert">{r.changed_fields.length?<p>{tr('Изменились условия участия')}: {r.changed_fields.map(k=>changedLabels[k]?tr(changedLabels[k]):null).filter(Boolean).join(', ')}</p>:<p>{tr('Условия изменились и вернулись к прежним. Подтвердите участие заново.')}</p>}</div>}{r.last_answer&&r.answered_at&&<p>{tr('Ответ получен')}: {r.last_answer==='yes'?tr('Участвуем'):tr('Не участвуем')} · {clubLocal(new Date(r.answered_at)).slice(0,16).replace('T',' ')}</p>}{r.state==='open'&&!r.can_answer&&<p>{tr('Срок ответа истек')}</p>}{r.cancel_reason&&<p>{r.cancel_reason}</p>}{r.can_answer&&(choice?.row===r?<><p>{tr('Подтвердите ответ')}: {choice.answer==='yes'?tr('Участвуем'):tr('Не участвуем')}</p><button className="ks-btn secondary" disabled={busy} onClick={()=>void save()}>{tr('Сохранить ответ')}</button><button className="ks-btn secondary" disabled={busy} onClick={()=>choose(null)}>{tr('Отмена')}</button></>:<>
    <button className="ks-btn secondary" disabled={busy||r.answer_state==='yes'} onClick={()=>choose({row:r,answer:'yes'})}>{tr('Участвуем')}</button><button className="ks-btn secondary" disabled={busy||r.answer_state==='no'} onClick={()=>choose({row:r,answer:'no'})}>{tr('Не участвуем')}</button></>)}</section>)}</main>;
}
