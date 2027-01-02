import { useEffect, useRef, useState } from 'react';
import { locale, tr } from '../i18n';
import { ExpandableTextarea } from '../ui/ExpandableTextarea';
import { Pill, SkeletonRows } from '../ui/components';
import './CompetitionInvitations.css';

// #987: presentation-only proposal. No live API or active App route.
// This adapter describes screen actions, not an approved RPC contract.
export type CompetitionKind = 'cup' | 'championship' | 'festival' | 'other';
export type CompetitionAnswer = 'yes' | 'no' | null;
export type CompetitionTerms = {
  title: string; kind: CompetitionKind; startOn: string; endOn: string; place: string;
  description: string; amount: string; currency: string; deadline: string;
};
export type InviteChild = { id: string; name: string; group: string; connected: boolean };
export type PastAnswer = { version: number; answer: CompetitionAnswer; at: string | null };
export type InviteRow = { child: InviteChild; answer: CompetitionAnswer; at: string | null; history: PastAnswer[] };
export type CompetitionCard = {
  id: string; tournamentId: string | null; terms: CompetitionTerms; version: number;
  rows: InviteRow[]; state: 'active' | 'cancelled' | 'finished';
};
export type TournamentChoice = { id: string; terms: CompetitionTerms };
export type OrganizerData = { tournaments: TournamentChoice[]; children: InviteChild[]; cards: CompetitionCard[] };
export type CompetitionDraft = { id: string | null; tournamentId: string | null; terms: CompetitionTerms; selected: string[] };
export type InvitationPreview = {
  draft: CompetitionDraft; children: InviteChild[]; materialChange: boolean;
  oldTerms: CompetitionTerms | null;
};
export type FamilyInvite = {
  id: string; childName: string; terms: CompetitionTerms; version: number; answer: CompetitionAnswer;
  at: string | null; history: PastAnswer[]; canReply: boolean; state: 'active' | 'cancelled' | 'finished';
};
export interface CompetitionInvitationAdapter {
  organizer(): Promise<OrganizerData>;
  preview(draft: CompetitionDraft): Promise<InvitationPreview>;
  publish(preview: InvitationPreview): Promise<CompetitionCard>;
  family(): Promise<FamilyInvite[]>;
  reply(invite: FamilyInvite, answer: Exclude<CompetitionAnswer, null>): Promise<FamilyInvite>;
}
const secondary = 'ks-btn secondary';
const freshTerms = (currency: string): CompetitionTerms => ({ title: '', kind: 'cup', startOn: '', endOn: '', place: '', description: '', amount: '', currency, deadline: '' });
const kindLabel = (kind: CompetitionKind) => ({ cup: tr('Кубок'), championship: tr('Чемпионат'), festival: tr('Фестиваль'), other: tr('Другое') }[kind]);
const statusLabel = (answer: CompetitionAnswer) => answer === 'yes' ? tr('Подтвердили') : answer === 'no' ? tr('Отказались') : tr('Ждем ответа');
const answerLabel = (answer: CompetitionAnswer) => answer === 'yes' ? tr('Участвуем') : answer === 'no' ? tr('Не участвуем') : tr('Ответ пока не дан');
const date = (s: string) => s ? new Date(s.slice(0, 10) + 'T12:00:00Z').toLocaleDateString(locale(), { dateStyle: 'medium', timeZone: 'UTC' }) : '—';
const deadlineLabel = (s: string) => s ? date(s) + (s.length > 10 ? ' · ' + s.slice(11,16) : '') : tr('До начала соревнования');
const feeLabel = (t: CompetitionTerms) => t.amount.trim() === '' ? tr('Уточняется') : Number(t.amount.replace(',', '.')) === 0 ? tr('Бесплатно') : t.amount + ' ' + t.currency;
const materialFields = ['startOn', 'endOn', 'place', 'description', 'amount'] as const;
const counts = (rows: InviteRow[]) => ({ pending: rows.filter(x => x.answer === null).length, yes: rows.filter(x => x.answer === 'yes').length, no: rows.filter(x => x.answer === 'no').length });

function TermsCard({ terms }: { terms: CompetitionTerms }) {
  return <div className="ks-card ci-terms">
    <Pill>{kindLabel(terms.kind)}</Pill>
    <h2>{terms.title}</h2>
    <dl>
      <div><dt>{tr('Дата')}</dt><dd>{date(terms.startOn)}{terms.endOn !== terms.startOn ? ' – ' + date(terms.endOn) : ''}</dd></div>
      <div><dt>{tr('Место')}</dt><dd>{terms.place}</dd></div>
      <div><dt>{tr('Стоимость')}</dt><dd>{feeLabel(terms)}</dd></div>
      <div><dt>{tr('Срок ответа')}</dt><dd>{deadlineLabel(terms.deadline)}</dd></div>
    </dl>
    <p>{terms.description}</p>
    <small className="muted">{tr('Стоимость носит информационный характер. Ответ не создает оплату или запись в состав.')}</small>
  </div>;
}
function Failure({ retry }: { retry: () => void }) {
  return <div className="ks-card ci-alert" role="alert"><p>{tr('Не удалось загрузить приглашения. Повторите попытку.')}</p><button className={secondary} onClick={retry}>{tr('Повторить загрузку')}</button></div>;
}
function Busy() { return <div role="status" aria-label={tr('Загрузка…')}><SkeletonRows count={3} avatar={false} /></div>; }
function History({ items }: { items: PastAnswer[] }) {
  if (!items.length) return null;
  return <div className="ci-history"><h3>{tr('История ответов')}</h3>{items.map((x, i) => <p key={i}>{tr('Версия {x}', { x: x.version })} · {answerLabel(x.answer)}{x.at ? ' · ' + deadlineLabel(x.at) : ''}</p>)}</div>;
}
function Back({ onClick, disabled = false }: { onClick: () => void; disabled?: boolean }) { return <button className={secondary + ' ci-back'} disabled={disabled} onClick={onClick}>‹ {tr('Назад')}</button>; }

function DraftForm({ draft, setDraft, children, tournaments, busy, preview }: {
  draft: CompetitionDraft; setDraft: (x: CompetitionDraft) => void; children: InviteChild[];
  tournaments: TournamentChoice[]; busy: boolean; preview: () => void;
}) {
  const [query, search] = useState(''), [group, filter] = useState('');
  const [origin, setOrigin] = useState(draft.tournamentId ? 'existing' : 'separate');
  const { terms } = draft;
  const update = (patch: Partial<CompetitionTerms>) => setDraft({ ...draft, terms: { ...terms, ...patch } });
  const groups = [...new Set(children.map(c => c.group))];
  const shown = children.filter(c => (!group || c.group === group) && (!query.trim() || c.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  const valid = !!terms.title.trim() && !!terms.place.trim() && !!terms.description.trim() && !!terms.startOn && !!terms.endOn && terms.endOn >= terms.startOn && (!terms.deadline || terms.deadline.slice(0,10) <= terms.startOn) && (terms.amount.trim() === '' || /^\d+(?:[.,]\d{1,2})?$/.test(terms.amount.trim())) && draft.selected.length > 0 && (origin === 'separate' || !!draft.tournamentId);
  return <form className="ci-form" onSubmit={e => {e.preventDefault(); if (valid && !busy) preview();}}>
    {!draft.id && <section className="ks-card ci-form">
      <h2>{tr('К какому соревнованию приглашение?')}</h2>
      <div className="ci-two">
        <button type="button" className={origin === 'existing' ? 'ks-btn' : secondary} aria-pressed={origin === 'existing'} onClick={() => {setOrigin('existing'); setDraft({...draft,tournamentId:null});}}>{tr('Существующий турнир')}</button>
        <button type="button" className={origin === 'separate' ? 'ks-btn' : secondary} aria-pressed={origin === 'separate'} onClick={() => {setOrigin('separate');setDraft({...draft,tournamentId:null,terms:freshTerms(terms.currency)});}}>{tr('Отдельное соревнование')}</button>
      </div>
      {origin === 'existing' && <label>{tr('Турнир')}<select className="ks-select" value={draft.tournamentId ?? ''} onChange={e => {const t=tournaments.find(x=>x.id===e.target.value);setDraft({...draft,tournamentId:t?.id??null,terms:t?{...t.terms}:freshTerms(terms.currency)});}}><option value="">{tr('Выберите турнир')}</option>{tournaments.map(t=><option value={t.id} key={t.id}>{t.terms.title}</option>)}</select></label>}
    </section>}
    <section className="ks-card ci-form">
      <h2>{tr('Условия участия')}</h2>
      <label>{tr('Тип соревнования')}<select className="ks-select" value={terms.kind} onChange={e=>update({kind:e.target.value as CompetitionKind})}>{(['cup','championship','festival','other'] as const).map(k=><option key={k} value={k}>{kindLabel(k)}</option>)}</select></label>
      <label>{tr('Название')}<input className="ks-input" value={terms.title} onChange={e=>update({title:e.target.value})} maxLength={100} required /></label>
      <div className="ci-two"><label>{tr('Дата начала')}<input className="ks-input" type="date" value={terms.startOn} onChange={e=>update({startOn:e.target.value,endOn:!terms.endOn||terms.endOn<e.target.value?e.target.value:terms.endOn})} required /></label>
      <label>{tr('Дата окончания')}<input className="ks-input" type="date" min={terms.startOn||undefined} value={terms.endOn} onChange={e=>update({endOn:e.target.value})} required /></label></div>
      <label>{tr('Место')}<input className="ks-input" value={terms.place} onChange={e=>update({place:e.target.value})} required /></label>
      <ExpandableTextarea label={tr('Условия участия')} rows={3} value={terms.description} onChange={description=>update({description})}/>
      <label>{tr('Стоимость')}<div className="ci-cost"><input aria-label={tr('Стоимость')} className="ks-input" inputMode="decimal" value={terms.amount} onChange={e=>update({amount:e.target.value})} placeholder={tr('Уточняется')} /><span>{terms.currency}</span></div></label>
      <label>{tr('Срок ответа')}<input className="ks-input" type="datetime-local" value={terms.deadline} onChange={e=>update({deadline:e.target.value})}/><small>{tr('Если срок не задан, ответ принимается до начала соревнования.')}</small></label>
    </section>
    <section className="ks-card ci-form">
      <h2>{tr('Выберите детей вручную')}</h2>
      <p className="muted">{tr('Фильтры помогают найти ребенка, но не выбирают всю группу.')}</p>
      <label>{tr('Поиск')}<input className="ks-input" type="search" value={query} onChange={e=>search(e.target.value)} /></label>
      <label>{tr('Группа')}<select className="ks-select" value={group} onChange={e=>filter(e.target.value)}><option value="">{tr('Все группы')}</option>{groups.map(g=><option key={g}>{g}</option>)}</select></label>
      <p><b>{tr('Выбрано: {x}',{x:draft.selected.length})}</b></p>
      {!shown.length&&<p className="muted">{tr('Нет результатов')}</p>}
      {shown.map(c=><label className="ci-child" key={c.id}><input type="checkbox" checked={draft.selected.includes(c.id)} onChange={e=>setDraft({...draft,selected:e.target.checked?[...draft.selected,c.id]:draft.selected.filter(x=>x!==c.id)})}/><span><strong>{c.name}</strong><small>{c.group}{!c.connected?' · '+tr('Нет связи с родителем'):''}</small></span></label>)}
    </section>
    <button className="ks-btn" disabled={!valid||busy}>{busy?tr('Загрузка…'):tr('Предпросмотр приглашений')}</button>
  </form>;
}

function PreviewCard({ preview, back, submit, busy }: { preview: InvitationPreview; back: () => void; submit: () => void; busy: boolean }) {
  const c=preview.children, linked=c.filter(x=>x.connected).length;
  return <>
    <h1>{tr('Предпросмотр приглашений')}</h1>
    <TermsCard terms={preview.draft.terms}/>
    {preview.materialChange && <section className="ks-card ci-alert"><h2>{tr('Изменились условия участия')}</h2><p>{tr('После публикации потребуется новый ответ; предыдущий останется в истории.')}</p>
      {preview.oldTerms&&<dl>{materialFields.filter(k=>preview.oldTerms![k]!==preview.draft.terms[k]).map(k=><div key={k}><dt>{{startOn:tr('Дата начала'),endOn:tr('Дата окончания'),place:tr('Место'),description:tr('Условия участия'),amount:tr('Стоимость')}[k]}</dt><dd>{preview.oldTerms![k]||'—'} → {preview.draft.terms[k]||'—'}</dd></div>)}</dl>}
    </section>}
    <div className="ci-tiles"><div className="ks-tile"><span>{tr('Выбрано детей')}</span><b>{c.length}</b></div><div className="ks-tile"><span>{tr('Есть связь')}</span><b>{linked}</b></div><div className="ks-tile"><span>{tr('Нет связи')}</span><b>{c.length-linked}</b></div></div>
    <section className="ks-card ci-form"><h2>{tr('Список приглашенных')}</h2>{c.map(x=><div className="ci-summary-row" key={x.id}><span><b>{x.name}</b><small>{x.group}</small></span><Pill tone={x.connected?'success':'warning'}>{x.connected?tr('Есть связь'):tr('Нет связи')}</Pill></div>)}</section>
    <p className="muted">{tr('Приглашения появятся в приложении. Сообщения в Telegram уходят, если они включены в «Настройках клуба».')}</p>
    <button className="ks-btn" disabled={busy} onClick={submit}>{busy?tr('Загрузка…'):preview.draft.id?tr('Опубликовать изменения'):tr('Опубликовать приглашения')}</button>
    <button className={secondary} disabled={busy} onClick={back}>{tr('Изменить условия и список')}</button>
  </>;
}

export function OrganizerCompetitionInvitations({ adapter, currency = 'GEL', onBack }: { adapter: CompetitionInvitationAdapter; currency?: string; onBack?: () => void }) {
  const [data,setData]=useState<OrganizerData|null>(null),[error,setError]=useState(false),[busy,setBusy]=useState(false),[publishing,setPublishing]=useState(false);
  const [screen,setScreen]=useState<'list'|'form'|'preview'|'summary'>('list');
  const [draft,setDraft]=useState<CompetitionDraft>({id:null,tournamentId:null,terms:freshTerms(currency),selected:[]});
  const [pv,setPreview]=useState<InvitationPreview|null>(null),[card,setCard]=useState<CompetitionCard|null>(null);
  const [tab,setTab]=useState<'all'|'pending'|'yes'|'no'>('all'), [notice,setNotice]=useState('');
  const seq=useRef(0),action=useRef(0),activeAction=useRef<'preview'|'publish'|null>(null);
  const cancelPreview=()=>{action.current++;activeAction.current=null;setBusy(false);setError(false);};
  const reload=async()=>{const token=++seq.current;setError(false);setData(null);try{const d=await adapter.organizer();if(token===seq.current)setData(d);}catch{if(token===seq.current)setError(true);}};
  useEffect(()=>{void reload();return()=>{seq.current++;action.current++;activeAction.current=null;};},[adapter]);
  const openNew=()=>{cancelPreview();setDraft({id:null,tournamentId:null,terms:freshTerms(currency),selected:[]});setNotice('');setError(false);setScreen('form');};
  const openCard=(c:CompetitionCard)=>{cancelPreview();setCard(c);setTab('all');setNotice('');setScreen('summary');};
  const edit=()=>{if(card){cancelPreview();setDraft({id:card.id,tournamentId:card.tournamentId,terms:{...card.terms},selected:card.rows.map(r=>r.child.id)});setError(false);setScreen('form');}};
  const preview=async()=>{
    if(activeAction.current)return;
    const request=++action.current;activeAction.current='preview';setBusy(true);setError(false);
    try{const result=await adapter.preview(draft);if(request===action.current){setPreview(result);setScreen('preview');}}
    catch{if(request===action.current)setError(true);}
    finally{if(request===action.current){activeAction.current=null;setBusy(false);}}
  };
  const publish=async()=>{
    if(!pv||activeAction.current)return;
    const request=++action.current;activeAction.current='publish';setBusy(true);setPublishing(true);setError(false);
    try{const c=await adapter.publish(pv);if(request===action.current){setCard(c);setData(d=>d?{...d,cards:[...d.cards.filter(x=>x.id!==c.id),c]}:d);setTab('all');setNotice(tr('Приглашения опубликованы в приложении'));setScreen('summary');}}
    catch{if(request===action.current)setError(true);}
    finally{if(request===action.current){activeAction.current=null;setPublishing(false);setBusy(false);}}
  };
  const back=()=>{if(activeAction.current==='publish')return;cancelPreview();if(screen==='preview')setScreen('form');else if(screen==='form'&&draft.id&&card)setScreen('summary');else if(screen!=='list')setScreen('list');else onBack?.();};
  const summary=card?counts(card.rows):null;
  return <main className="page ci-page">
    {(screen!=='list'||onBack)&&<Back onClick={back} disabled={publishing}/>}
    {!data ? (error?<Failure retry={()=>void reload()}/>:<Busy/>) : <>
      {error&&<div className="ks-card ci-alert" role="alert">{tr('Не удалось сохранить изменения. Повторите попытку.')}</div>}
      {screen==='list'&&<><h1>{tr('Приглашения на соревнования')}</h1><p className="muted">{tr('Выберите конкретных детей и соберите ответы семей.')}</p><button className="ks-btn" onClick={openNew}>{tr('Новое приглашение')}</button>
        {!data.cards.length&&<div className="ks-card">{tr('Пока нет приглашений')}</div>}
        {data.cards.map(c=><button className="ks-card ci-card-button" key={c.id} onClick={()=>openCard(c)}><strong>{c.terms.title}</strong><small>{date(c.terms.startOn)} · {c.terms.place}</small><span>{tr('Приглашено: {x}',{x:c.rows.length})} · {tr('Ждем ответа')}: {counts(c.rows).pending}</span></button>)}</>}
      {screen==='form'&&<><h1>{draft.id?tr('Изменение приглашения'):tr('Новое приглашение')}</h1><DraftForm draft={draft} setDraft={setDraft} children={data.children} tournaments={data.tournaments} busy={busy} preview={()=>void preview()}/></>}
      {screen==='preview'&&pv&&<PreviewCard preview={pv} back={back} submit={()=>void publish()} busy={busy}/>}
      {screen==='summary'&&card&&summary&&<><h1>{tr('Ответы на приглашения')}</h1>{notice&&<p role="status" className="ci-ok">{notice}</p>}<TermsCard terms={card.terms}/><button className={secondary} disabled={card.state!=='active'} onClick={edit}>{tr('Изменить условия')}</button>
        <div className="ci-tiles">{(['pending','yes','no'] as const).map(k=><button key={k} className="ks-tile ci-status-tile" aria-pressed={tab===k} onClick={()=>setTab(tab===k?'all':k)}><span>{k==='pending'?tr('Ждем ответа'):k==='yes'?tr('Подтвердили'):tr('Отказались')}</span><b>{summary[k]}</b></button>)}</div>
        <button className={secondary} aria-pressed={tab==='all'} onClick={()=>setTab('all')}>{tr('Все приглашенные')}</button>
        <section className="ks-card ci-form"><h2>{tr('Список приглашенных')}</h2>{card.rows.filter(r=>tab==='all'||(tab==='pending'?r.answer===null:r.answer===tab)).map(r=><div key={r.child.id} className="ci-summary-row"><span><b>{r.child.name}</b><small>{r.child.group}{!r.child.connected?' · '+tr('Нет связи с родителем'):''}</small>{r.at&&<small>{tr('Ответ получен')}: {deadlineLabel(r.at)}</small>}<History items={r.history}/></span><Pill tone={r.answer==='yes'?'success':r.answer==='no'?'neutral':'warning'}>{statusLabel(r.answer)}</Pill></div>)}
          {!card.rows.some(r=>tab==='all'||(tab==='pending'?r.answer===null:r.answer===tab))&&<p className="muted">{tr('Нет ответов в этой категории')}</p>}
        </section></>}
    </>}
  </main>;
}

export function ParentCompetitionInvitations({ adapter, onBack }: { adapter: CompetitionInvitationAdapter; onBack?: () => void }) {
  const [rows,setRows]=useState<FamilyInvite[]|null>(null),[error,setError]=useState(false),[selected,select]=useState<string|null>(null);
  const [choice,choose]=useState<Exclude<CompetitionAnswer,null>|null>(null),[notice,setNotice]=useState('');
  const [pending,setPending]=useState<Set<string>>(new Set());
  const seq=useRef(0),view=useRef(0),activeReplies=useRef(new Set<string>());
  const navigate=(id:string|null)=>{view.current++;select(id);choose(null);setNotice('');setError(false);};
  const load=async()=>{const n=++seq.current;activeReplies.current.clear();setPending(new Set());setRows(null);setError(false);try{const r=await adapter.family();if(n===seq.current)setRows(r);}catch{if(n===seq.current)setError(true);}};
  useEffect(()=>{void load();return()=>{seq.current++;view.current++;activeReplies.current.clear();};},[adapter]);
  const item=rows?.find(r=>r.id===selected);
  const busy=!!item&&pending.has(item.id);
  const answer=async()=>{
    if(!item||!choice||activeReplies.current.has(item.id)||!item.canReply)return;
    const originatingId=item.id,originatingView=view.current,generation=seq.current;
    const sameView=()=>generation===seq.current&&originatingView===view.current;
    activeReplies.current.add(originatingId);setPending(new Set(activeReplies.current));setError(false);
    try{
      const updated=await adapter.reply(item,choice);
      // Keep the accepted answer in its own card, even when another card is open.
      if(generation===seq.current)setRows(rs=>rs?.map(r=>r.id===originatingId?updated:r)??[]);
      if(sameView()){choose(null);setNotice(tr('Ответ сохранен'));}
    }catch{if(sameView())setError(true);}
    finally{if(generation===seq.current){activeReplies.current.delete(originatingId);setPending(new Set(activeReplies.current));}}
  };
  return <main className="page ci-page">
    {(selected||onBack)&&<Back onClick={()=>{if(selected)navigate(null);else {view.current++;onBack?.();}}}/>}
    <h1>{selected?tr('Приглашение на соревнование'):tr('Приглашения на соревнования')}</h1>
    {!rows ? (error?<Failure retry={()=>void load()}/>:<Busy/>) : !item ? <>
      {!rows.length&&<div className="ks-card">{tr('Пока нет приглашений')}</div>}
      {rows.map(r=><button className="ks-card ci-card-button" key={r.id} onClick={()=>navigate(r.id)}><b>{r.terms.title}</b><span>{r.childName}</span><small>{date(r.terms.startOn)} · {r.terms.place}</small><Pill tone={r.answer==='yes'?'success':r.answer==='no'?'neutral':'warning'}>{answerLabel(r.answer)}</Pill></button>)}
    </> : <>
      <section className="ks-card ci-form"><span className="muted">{tr('Ребенок')}</span><h2>{item.childName}</h2><Pill tone={item.answer==='yes'?'success':item.answer==='no'?'neutral':'warning'}>{answerLabel(item.answer)}</Pill>{item.at&&<small>{tr('Ответ получен')}: {deadlineLabel(item.at)}</small>}</section>
      <TermsCard terms={item.terms}/>
      {item.answer===null&&item.history.length>0&&<div className="ks-card ci-alert"><b>{tr('Изменились условия участия')}</b><p>{tr('Пожалуйста, подтвердите участие заново.')}</p></div>}
      {notice&&<p role="status" className="ci-ok">{notice}</p>}
      {error&&<div className="ks-card ci-alert" role="alert">{tr('Не удалось сохранить ответ. Повторите попытку.')}</div>}
      {!item.canReply?<p className="ks-card">{item.state==='cancelled'?tr('Соревнование отменено'):item.state==='finished'?tr('Соревнование завершено'):tr('Срок ответа истек')}</p>:choice?<section className="ks-card ci-form"><h2>{tr('Подтвердите ответ')}</h2><p><b>{item.childName}</b> · {answerLabel(choice)}</p><p>{tr('Стоимость')}: {feeLabel(item.terms)}</p><button className="ks-btn" disabled={busy} onClick={()=>void answer()}>{busy?tr('Загрузка…'):tr('Сохранить ответ')}</button><button className={secondary} disabled={busy} onClick={()=>{choose(null);setError(false);}}>{tr('Отмена')}</button></section>:<>
        <h2>{item.answer===null?tr('Ответить на приглашение'):tr('Изменить ответ')}</h2><div className="ci-two"><button className={item.answer==='yes'?secondary:'ks-btn'} disabled={busy||item.answer==='yes'} onClick={()=>choose('yes')}>{tr('Участвуем')}</button><button className={secondary} disabled={busy||item.answer==='no'} onClick={()=>choose('no')}>{tr('Не участвуем')}</button></div>
      </>}
      <section className="ks-card"><History items={item.history}/>{!item.history.length&&<p className="muted">{tr('Предыдущих ответов нет')}</p>}</section>
    </>}
  </main>;
}
