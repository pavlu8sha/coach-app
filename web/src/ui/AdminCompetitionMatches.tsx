import { useEffect,useRef,useState } from 'react';
import type { ReactNode } from 'react';
type EventRow={id:string;name:string|null;team:string;kind:string;status?:'active'|'finished'|'cancelled'};
const eventTitle=(e:EventRow)=>e.name??tr(({cup:'Кубок',championship:'Чемпионат',festival:'Фестиваль'} as Record<string,string>)[e.kind]??'Событие');
import {clubLocal} from '../lib/clubTime';
import { useNavState } from '../nav';
import { supabase } from '../lib/supabase';
import { tr } from '../i18n';
import { competitionSaveErrorKind } from '../lib/userError';
import { currencySign } from '../lib/currency';
import '../screens/CompetitionInvitations.css';
import { EmptyState, ListRow, SkeletonRows } from './components';
import { BackNav } from './nav';
import { ExpandableTextarea } from './ExpandableTextarea';
type Details={tournament_id:string|null;kind:string|null;name:string|null;starts_on:string|null;ends_on:string|null;starts_time:string|null;place:string|null;terms:string|null;fee:number|null;answer_until:string|null};
type Child={player_id:string;full_name:string;group_name:string|null;has_family:boolean};
type Invite=Child&{player_status:string;last_answer?:string|null;answered_at?:string|null;answered_by_name?:string|null;status:'active'|'revoked';answer_state:string|null};
type Card=Details&{competition_id:string;revision:number;terms_token:string;state:'draft'|'open'|'cancelled'|'finished';invites:Invite[];deadline:string};
type ListRow=Pick<Card,'competition_id'|'name'|'state'> & {waiting:number;confirmed:number;declined:number};
const blank:Details={tournament_id:null,kind:'cup',name:null,starts_on:null,ends_on:null,starts_time:null,place:null,terms:null,fee:null,answer_until:null};
async function call<T>(name:string,args?:Record<string,unknown>):Promise<T>{const r=await supabase.rpc(name,args);if(r.error)throw r.error;return r.data as T;}
const details=(c:Card):Details=>Object.fromEntries(Object.keys(blank).map(k=>[k,c[k as keyof Details]])) as Details;
const state=(s:Card['state'])=>tr(s==='draft'?'Черновик':s==='open'?'Активное':s==='cancelled'?'Отмененное':'Завершенное');
const answer=(s:string|null)=>tr(s==='yes'?'Подтвердили':s==='no'?'Отказались':s==='reconfirm'?'Пожалуйста, подтвердите участие заново.':'Ждем ответа');
const historyFields: Record<string,string>={name:'Название',kind:'Тип',starts_on:'Дата',ends_on:'Дата окончания',starts_time:'Время',place:'Место',terms:'Условия участия',fee:'Стоимость',answer_until:'Срок ответа'};
function HistoryValues({value}:{value:unknown}){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const r=value as Record<string,unknown>;
 return <dl>{Object.entries(historyFields).filter(([k])=>k in r).map(([k,label])=><div key={k}><dt>{tr(label)}</dt><dd>{r[k]===null?k==='fee'?tr('Уточняется'):'—':typeof r[k]==='number'&&k==='fee'?r[k]===0?tr('Бесплатно'):String(r[k])+' '+currencySign():typeof r[k]==='string'?k==='kind'?tr(({cup:'Кубок',championship:'Чемпионат',festival:'Фестиваль',other:'Другое'} as Record<string,string>)[r[k] as string]??'Другое'):String(r[k]):'—'}</dd></div>)}</dl>;
}
export default function AdminCompetitionMatches({admin,children,atBase=true}:{admin:boolean;children:ReactNode|((entry:ReactNode)=>ReactNode);atBase?:boolean}){
 const [open,setOpen]=useNavState('cm.competitionInvites',false);
 if(!admin)return <>{typeof children==='function'?children(null):children}</>;
 const organizerOpen=atBase&&open;
 const entry=atBase&&!organizerOpen?<div className="ci-entry"><ListRow icon="trophy" title={tr('Приглашения на соревнования')} onClick={()=>setOpen(true)}/></div>:null;
 return <>
   {typeof children!=='function'&&entry}
   <div hidden={organizerOpen} style={{display:organizerOpen?'none':'contents'}}>{typeof children==='function'?children(entry):children}</div>
   {organizerOpen&&<AdminCompetitionFeed back={()=>setOpen(false)}/>}
 </>;
}
export function AdminCompetitionFeed({back}:{back:()=>void}){
 const [rows,setRows]=useState<ListRow[]>([]),[children,setChildren]=useState<Child[]>([]),[card,setCard]=useState<Card|null>(null),[form,setForm]=useState<Details|null>(null),[chosen,setChosen]=useState<string[]>([]),[id,setId]=useState<string|null>(null),[preview,setPreview]=useState(false),[busy,setBusy]=useState(false),[failed,fail]=useState(false),[reconfirm,setReconfirm]=useState(false),[reason,setReason]=useState(''),[history,setHistory]=useState<{at:string;action:string;player_name:string|null;actor_name:string|null;details?:Record<string,unknown>}[]|null>(null);
 const [events,setEvents]=useState<EventRow[]|null>(null),[validation,setValidation]=useState(false);
 const [query,setQuery]=useState(''),[group,setGroup]=useState(''),[response,setResponse]=useState('all');
 const lock=useRef(false),alive=useRef(true);
 const [uncertain,setUncertain]=useState(false);
 async function list(){const [l,c,e]=await Promise.all([call<ListRow[]>('competition_list'),call<Child[]>('competition_candidates'),call<EventRow[]>('event_list')]);if(!Array.isArray(e)||!Array.isArray(l)||!Array.isArray(c))throw new Error('Incomplete invitations snapshot');if(alive.current){setRows(l);setChildren(c);setEvents(e);}return l;}
 async function read(p:string){const c=await call<Card>('competition_get',{p_id:p});if(alive.current){setCard(c);setId(p);setChosen(c.invites.filter(x=>x.status==='active').map(x=>x.player_id));setForm(null);setPreview(false);setReconfirm(false);setValidation(false);setHistory(null);setQuery('');setGroup('');setResponse('all');}return c;}
 async function run(fn:()=>Promise<unknown>,mutation=false){if(lock.current)return;lock.current=true;setBusy(true);fail(false);try{await fn();}catch{if(alive.current){fail(true);if(mutation)setUncertain(true);setPreview(false);setReconfirm(false);}}finally{lock.current=false;if(alive.current)setBusy(false);}}
 useEffect(()=>{alive.current=true;void run(list);return()=>{alive.current=false;};},[]);
 function reset(){setUncertain(false);setQuery('');setGroup('');setResponse('all');setValidation(false);setId(null);setCard(null);setForm(null);setPreview(false);setHistory(null);setReconfirm(false);setReason('');}
 async function save(confirm:boolean){
   if(!form||!id)return;
   setValidation(false);
   // Only an explicit validation failure from the write itself proves no save occurred.
   try{await call('competition_save',{p_id:id,p_revision:card?.revision??null,p_details:form,p_confirm:confirm});}
   catch(e){
     const kind=competitionSaveErrorKind(e);
     if(kind==='reconfirm'){setReconfirm(true);return;}
     if(kind==='validation'){setValidation(true);setReconfirm(false);return;}
     throw e;
   }
   await read(id);await list();
 }
 async function recover(){
   if(!id){await list();setUncertain(false);return;}
   try{await read(id);}
   catch(e){
     // A new draft with an unknown write outcome must keep its UUID. A not-found
     // response alone is insufficient; confirm the row is absent from the admin list.
     if((e as {code?:string}).code!=='P0002')throw e;
     const current=await list();
     if(current.some(r=>r.competition_id===id))throw e;
     if(card||!form){reset();return;}
     // The next click is an explicit manual Save, never a replay here.
     setReconfirm(false);setValidation(false);setUncertain(false);
     return;
   }
   await list();setUncertain(false);
 }
 function goBack(){
   if(lock.current||uncertain)return;
   if(preview){setPreview(false);return;}
   if(form&&card){setForm(null);setValidation(false);setReconfirm(false);return;}
   if(id){reset();void run(list);return;}
   back();
 }
 const eligible=(events??[]).filter(x=>x.status!=='cancelled'&&x.status!=='finished');
 const selectedEvent=form?.tournament_id?(events??[]).find(x=>x.id===form.tournament_id):undefined;
 // Candidates include active players only. Previously invited inactive players must
 // remain visible so the admin can explicitly withdraw them from the full set.
 const activeIds=new Set(children.map(c=>c.player_id));
 const candidates=[...children,...(card?.invites??[]).filter(c=>c.status==='active'&&!activeIds.has(c.player_id))];
 const matchesCandidate=(c:Child)=>(!group||c.group_name===group)&&[c.full_name,c.group_name??''].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
 const visibleResponses=(card?.invites??[]).filter(x=>response==='all'||(x.status==='active'&&(response==='waiting'?['waiting','reconfirm'].includes(x.answer_state??''):x.answer_state===response)));
 const currentInvites=(card?.invites??[]).filter(x=>x.status==='active');
 const input=(k:keyof Details,label:string,type='text',optional=true)=>{
   const value=form?.[k]??'', temporal=['date','time','datetime-local'].includes(type);
   const disabled=!!form?.tournament_id&&['starts_on','fee'].includes(k);
   const change=(v:string)=>{setForm(f=>f&&({...f,[k]:v===''?null:k==='fee'?Number(v):v}));setReconfirm(false);};
   const placeholder=k==='name'?tr('Введите название'):k==='place'?tr('Укажите место'):k==='terms'?tr('Условия участия'):k==='fee'?tr('Уточняется'):tr('Не выбрано');
   return <div className="ci-field">
     <label className="ks-label" htmlFor={'ci-'+k}>{tr(label)} {optional&&<span className="ci-optional" aria-hidden="true">{tr('Необязательно')}</span>}</label>
     {k==='terms'?<div className="ci-textarea"><ExpandableTextarea id={'ci-'+k} label={tr(label)} hideLabel expandable={false} rows={3} value={String(value)} placeholder={placeholder} onChange={change}/></div>:<div className={temporal?'ci-temporal'+(!value?' ci-temporal-empty':''):undefined}>
       <input id={'ci-'+k} aria-label={tr(label)} className="ks-input" type={type} disabled={disabled} value={value} aria-required={!optional&&!disabled} placeholder={temporal?undefined:placeholder} onChange={e=>change(e.target.value)}/>
       {temporal&&!value&&<span className="ci-temporal-placeholder" aria-hidden="true">{placeholder}</span>}
     </div>}
   </div>;
 };
 // 0490 (#987): публикация, смена условий, списка и отмена могут уйти семьям в Telegram
 const notice=<p className="muted ci-form-hint">{tr('Если в «Настройках клуба» включены сообщения о соревнованиях, родители с доступом к ребенку, не отключившие уведомления, могут получить сообщение в Telegram.')}</p>;
 return <main className="page ci-page ci-production"><div className="ci-back-wrap" inert={busy||uncertain}><BackNav onBack={goBack}/></div><h1>{tr(form?(card?.state==='open'?'Изменить условия':'Новое приглашение'):'Приглашения на соревнования')}</h1>
 {validation&&<p className="ks-card ci-alert" role="alert">{tr('Проверьте поля приглашения и сохраните снова.')}</p>}
 {failed&&<div className="ks-card ci-alert" role="alert">{tr('Не удалось сохранить изменения. Повторите попытку.')}<button className="ks-btn secondary" disabled={busy} onClick={()=>void run(recover)}>{tr('Повторить')}</button></div>}
 {!id?<><button className="ks-btn" disabled={busy||failed||events===null} onClick={()=>{setId(crypto.randomUUID());setForm({...blank});setCard(null);}}>{tr('Новое приглашение')}</button>{busy&&!rows.length?<SkeletonRows count={3}/>:!failed&&!rows.length?<EmptyState icon="trophy" title={tr('Пока нет приглашений')} text={tr('Создайте приглашение, чтобы собрать ответы семей.')}/>:null}{rows.map(r=><button key={r.competition_id} className="ks-card ci-card-button" disabled={busy||failed} onClick={()=>void run(async()=>{await read(r.competition_id);})}><b>{r.name}</b><small>{state(r.state)} · {tr('Ждем ответа')}: {r.waiting}</small></button>)}</>:form?<section className="ks-card ci-form">
 {!card&&(eligible.length>0||!!form.tournament_id)&&<label className="ks-label">{tr('Турнир')}<select className="ks-select" value={form.tournament_id??''} onChange={e=>setForm({...form,tournament_id:e.target.value||null,kind:e.target.value?null:'cup',starts_on:null,fee:null,name:null})}><option value="">{tr('Отдельное соревнование')}</option>{form.tournament_id&&!eligible.some(e=>e.id===form.tournament_id)&&<option value={form.tournament_id} disabled>{selectedEvent?eventTitle(selectedEvent):tr('Турнир')} · {tr('Недоступно')}</option>}{eligible.map(e=><option key={e.id} value={e.id}>{eventTitle(e)} · {e.team}</option>)}</select></label>}<label className="ks-label">{tr('Тип')}<select className="ks-select" disabled={!!form.tournament_id} value={form.kind??''} onChange={e=>setForm({...form,kind:e.target.value})}>{['cup','championship','festival','other'].map((v,i)=><option key={v} value={v}>{tr(['Кубок','Чемпионат','Фестиваль','Другое'][i])}</option>)}</select></label>
 {input('name','Название','text',!!form.tournament_id)}
 <div className="ci-field-pair">{input('starts_on','Дата','date',false)}{input('ends_on','Дата окончания','date')}</div>
 {input('starts_time','Время','time')}{input('place','Место','text',false)}{input('terms','Условия участия')}{input('fee','Стоимость','number')}{input('answer_until','Срок ответа','datetime-local')}
 <p className="muted ci-form-hint">{tr('Для публикации нужны дата, место и хотя бы один ребенок.')}</p>
 {card?.state==='open'&&notice}
 {reconfirm?<><p role="alert">{tr('Изменились условия участия')} · {tr('Пожалуйста, подтвердите участие заново.')}</p><button className="ks-btn" disabled={busy} onClick={()=>void run(()=>save(true),true)}>{tr('Подтвердить')}</button></>:<button className="ks-btn" disabled={busy||failed} onClick={()=>void run(()=>save(false),true)}>{tr(card?.state==='open'?'Сохранить изменения':'Сохранить черновик')}</button>}
 </section>:card&&<><section className="ks-card ci-form"><h2>{card.name}</h2><p>{state(card.state)} · {card.starts_on} {card.ends_on} {card.starts_time}</p><p>{card.place}</p><p>{card.terms}</p><p>{tr('Стоимость')}: {card.fee===null?tr('Уточняется'):card.fee===0?tr('Бесплатно'):card.fee+' '+currencySign()}</p>{card.deadline&&<p>{tr('Срок ответа')}: {clubLocal(new Date(card.deadline)).slice(0,16).replace('T',' ')}</p>}
 {(card.state==='draft'||card.state==='open')&&!preview&&<button className="ks-btn secondary" disabled={busy||failed} onClick={()=>{setForm(details(card));setReconfirm(false);}}>{tr('Изменить условия')}</button>}
 </section>{preview?<section className="ks-card ci-form"><h2>{tr('Предпросмотр приглашений')}</h2><p>{tr('Черновик')}</p>{card.invites.filter(x=>x.status==='active').map(x=><p key={x.player_id}>{x.full_name} · {x.group_name} {!x.has_family&&tr('Нет связи с родителем')}</p>)}{notice}<button className="ks-btn" disabled={busy||failed} onClick={()=>void run(async()=>{await call('competition_publish',{p_id:card.competition_id,p_revision:card.revision,p_terms_token:card.terms_token});await read(card.competition_id);await list();},true)}>{tr('Опубликовать приглашения')}</button></section>:<>
 <section className="ks-card ci-form"><h2>{tr('Список приглашенных')}</h2><div className="ci-tiles">{['waiting','yes','no'].map(v=><button className="ks-tile ci-status-tile" aria-pressed={response===v} key={v} onClick={()=>setResponse(response===v?'all':v)}>{answer(v)}<b>{currentInvites.filter(x=>v==='waiting'?['waiting','reconfirm'].includes(x.answer_state??''):x.answer_state===v).length}</b></button>)}</div><button className="ks-btn secondary" onClick={()=>setResponse('all')}>{tr('Все приглашенные')}</button>{visibleResponses.map(x=><p key={x.player_id}>{x.full_name} · {x.status==='active'?answer(x.answer_state):tr('Отмена')}{x.answer_state==='reconfirm'&&x.last_answer?' · '+tr('Предыдущий ответ')+': '+answer(x.last_answer):''}{x.answered_by_name?' · '+x.answered_by_name:''}{x.answered_at?' · '+clubLocal(new Date(x.answered_at)).slice(0,16).replace('T',' '):''}</p>)}
 {(card.state==='draft'||card.state==='open')&&<><label>{tr('Поиск')}<input className="ks-input" value={query} onChange={e=>setQuery(e.target.value)}/></label><label>{tr('Группа')}<select className="ks-select" value={group} onChange={e=>setGroup(e.target.value)}><option value="">{tr('Все группы')}</option>{[...new Set(candidates.map(c=>c.group_name).filter(Boolean))].map(g=><option key={g} value={g??''}>{g}</option>)}</select></label><p>{tr('Выбрано детей')}: {chosen.length}</p>{candidates.filter(matchesCandidate).map(c=><label key={c.player_id} className="ci-child"><input type="checkbox" disabled={busy||(!activeIds.has(c.player_id)&&!chosen.includes(c.player_id))} checked={chosen.includes(c.player_id)} onChange={e=>setChosen(old=>e.target.checked?[...old,c.player_id]:old.filter(x=>x!==c.player_id))}/>{c.full_name} · {c.group_name} {!activeIds.has(c.player_id)&&tr('Неактивный игрок')} {!c.has_family&&tr('Нет связи с родителем')}</label>)}{card.state==='open'&&notice}<button className="ks-btn" disabled={busy||failed||chosen.length>500} onClick={()=>void run(async()=>{if(card.state==='open'&&!window.confirm(tr('Изменить условия и список')))return;await call('competition_invites_set',{p_id:card.competition_id,p_revision:card.revision,p_players:chosen});const c=await read(card.competition_id);if(c.state==='draft')setPreview(true);await list();},true)}>{tr(card.state==='draft'?'Предпросмотр приглашений':'Сохранить изменения')}</button></>}
 </section>{card.state==='draft'&&<button className="ks-btn secondary" disabled={busy||failed} onClick={()=>void run(async()=>{if(!window.confirm(tr('Удалить черновик?')))return;await call('competition_delete_draft',{p_id:card.competition_id});reset();await list();},true)}>{tr('Удалить черновик')}</button>}
 {card.state==='open'&&<section className="ks-card ci-form"><label>{tr('Причина отмены')}<input className="ks-input" value={reason} maxLength={200} onChange={e=>setReason(e.target.value)}/></label>{notice}<button className="ks-btn secondary" disabled={busy||failed||!reason.trim()} onClick={()=>void run(async()=>{if(!window.confirm(tr('Отменить соревнование?')))return;await call('competition_cancel',{p_id:card.competition_id,p_revision:card.revision,p_reason:reason.trim()});await read(card.competition_id);await list();},true)}>{tr('Отменить соревнование')}</button></section>}
 <button className="ks-btn secondary" disabled={busy||failed} onClick={()=>void run(async()=>setHistory(await call('competition_history',{p_id:card.competition_id,p_player:null})))}>{tr('История')}</button>{history?.map((h,i)=><section className="ks-card ci-terms" key={i}><p>{h.at} · {tr(({created:'Создано',updated:'Обновлено',published:'Опубликовано',cancelled:'Отмена',invited:'Приглашено',revoked:'Отозвано',answered:'Ответ получен'} as Record<string,string>)[h.action]??'История')} · {h.player_name} · {h.actor_name}{h.details?.answer==='yes'||h.details?.answer==='no'? ' · '+answer(h.details.answer):''}{typeof h.details?.reset==='number'?' · '+tr('Ждем ответа')+': '+h.details.reset:''}</p>{h.details?.source==='tournament'&&<p>{tr('Турнир')}</p>}{h.details?.previous==='yes'||h.details?.previous==='no'?<p>{tr('Предыдущий ответ')}: {answer(h.details.previous)}</p>:null}{Boolean(h.details?.before)&&<><h3>{tr('Было')}</h3><HistoryValues value={h.details?.before}/></>}{Boolean(h.details?.after)&&<><h3>{tr('Стало')}</h3><HistoryValues value={h.details?.after}/></>}{Boolean(h.details?.terms)&&<><h3>{tr('Условия участия')}</h3><HistoryValues value={h.details?.terms}/></>}</section>)}</>}
 </>}
 </main>;
}
