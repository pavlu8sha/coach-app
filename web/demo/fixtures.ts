import { fake, chooseUser } from './adapter';
import { lang, tr } from '../src/i18n';
export type DemoRole = 'owner' | 'admin' | 'coach' | 'parent' | 'child' | 'guest';
export const roles: DemoRole[] = ['parent','child','coach','admin','owner','guest'];
export const demoClub = 'club-demo';
export const groups = [{ id:'demo-u10', name:'U10-A', club_id:demoClub, has_subscription:true },{id:'demo-u12', name:'U12-A', club_id:demoClub,has_subscription:true}];
const today = () => new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Tbilisi'});
const day = (n = 0) => new Date(Date.parse(today()+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const month = (n = 0) => {const d=new Date(today()+'T12:00:00Z'); d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,10);};
const mk = (id:string, first:string, number:number, group=groups[0]) => ({
 id, club_id:demoClub, full_name:first+' Demo', group_id:group.id, groups:group, birth_date:'2016-04-11', status:'active', external_id:'DEMO-'+number,
 joined_on:day(-90), created_at:day(-90), pay_mode:'subscription', player_profiles:{ first_name:first,last_name:'Demo', primary_position:tr('Нападающий'), jersey_number:number,jersey_team:group.name.split('-')[0],jersey_season_start:'2026-09-01'},
});
export const demoChild = {id:'demo-p1', name:'Alex Demo', group:'U10-A'};
const storageKey='academy-demo-1536';
type DemoState = { booked:string[]; orders:any[]; sessions:any[]; attendance:any[]; payments:any[]; complete:boolean; guest:boolean; role:DemoRole };
let state: DemoState;
const store = () => { try { sessionStorage.setItem(storageKey,JSON.stringify(state)); } catch {} };
const initState = ():DemoState => ({
 booked:[], orders:[], sessions:[], attendance:[], complete:false, guest:false, role:'parent',
 payments:[{id:'demo-pay1',player_id:demoChild.id,amount:85,paid_on:day(-3),for_month:month(),method:'cash'}, {id:'demo-pay2',player_id:demoChild.id,amount:120,paid_on:month(-1),for_month:month(-1),method:'transfer'}, {id:'demo-pay3',player_id:'demo-p2',amount:120,paid_on:day(-4),for_month:month(),method:'transfer'}],
});
function restore():DemoState {
 try { const s=JSON.parse(sessionStorage.getItem(storageKey)??'null'); if(s && roles.includes(s.role) && Array.isArray(s.booked)&&Array.isArray(s.orders)&&Array.isArray(s.sessions)&&Array.isArray(s.attendance)&&Array.isArray(s.payments))return s; } catch {}
 return initState();
}
export function role(): DemoRole { return state.role; }
export const guestSubmitted=()=>state.guest;
export function mockGuestApply(){state.guest=true;store();}
export function selectRole(r:DemoRole){ state.role=r; chooseUser(r);store(); }
// Demo-only ledger: one point per synthetic present mark. Seeded history is
// combined with saved marks, so repeated edits do not create duplicate points.
const seededDates=()=>[-6,-4,-2].map(n=>day(n));
function demoAttendance(p:string) {
 const byDay = new Map<string,string>(seededDates().map(d=>[d,'present']));
 for (const a of state.attendance.filter(a=>a.player_id===p)) {
   const ss=state.sessions.find(s=>s.id===a.session_id);
   if(ss)byDay.set(ss.source_key.slice(4),a.status);
 }
 return [...byDay.entries()].sort((a,b)=>a[0].localeCompare(b[0]));
}
const thresholds=[{count:6,bonus:1},{count:12,bonus:2},{count:24,bonus:4},{count:48,bonus:8}];
function seriesAndPoints(p:string) {
 const records=demoAttendance(p);
 let current=0,record=0,current_from:string|null=null,last_break:string|null=null,lastPresent:string|null=null;
 const finished_runs:{length:number;from:string;to:string}[]=[];
 const rows:any[]=[];
 for(const [d,status] of records) {
   if(status==='present'){
     if(!current)current_from=d;
     current++;record=Math.max(current,record);lastPresent=d;
     rows.push({id:'demo-point-'+p+'-'+d,player_id:p,points:1,event_date:d,source_type:'group_session',reason_code:'attended',components:{class:'regular',base:1},status:'active'});
     const threshold=thresholds.find(t=>current===t.count);
     if(threshold)rows.push({id:'demo-bonus-'+p+'-'+d,player_id:p,points:threshold.bonus,event_date:d,source_type:'series_bonus',reason_code:'series',components:{threshold:threshold.count},status:'active'});
   } else if(status==='absent') {
     if(current&&current_from&&lastPresent)finished_runs.push({length:current,from:current_from,to:lastPresent});
     current=0;current_from=null;last_break=d;
   }
 }
 const next=thresholds.find(t=>current<t.count);
 return {rows,series:{current,record,current_from,last_break,finished_runs,next_threshold: next?String(next.count):null,next_bonus:next?String(next.bonus):null,remaining:next?next.count-current:null}};
}
function syncTables() { fake.db.sessions=state.sessions; fake.db.attendance=state.attendance; fake.db.payments=state.payments; fake.db.points_ledger=fake.db.players.flatMap((p:any)=>seriesAndPoints(p.id).rows); }
const money = (p:string,m:string) => state.payments.filter(x=>x.player_id===p && x.for_month===m).reduce((v,x)=>v+Number(x.amount),0);
const catalog = [{kit:'Тренировочная форма',price:70},{kit:'Игровая форма',price:95},{kit:'Дождевик',price:85}];
const dates = [{id:'demo-b1',kind:'individual',offset:1,time:'17:00',ends:'18:00',title:'Индивидуальная тренировка',amount:35},{id:'demo-b2',kind:'extra',offset:3,time:'11:00',ends:'12:00',title:'Дополнительная тренировка',amount:20},{id:'demo-b3',kind:'goalkeeper',offset:5,time:'16:00',ends:'17:00',title:'Вратарская тренировка',amount:35}];
const history = (p:string)=>demoAttendance(p).map(([day,status])=>({day,starts_at:'17:00',kind:'group',title:tr('Групповая тренировка'),group_name:'U10-A',status}));
const eventRows=()=>[
 {event_id:'training:demo1',event_type:'training',event_date:day(),event_time:'17:00',event_status:'upcoming',title:tr('Групповая тренировка')+' · U10-A',location:'Field A'},
 {event_id:'match:demo-match-next',event_type:'match',event_date:day(2),event_time:'11:00',event_status:'upcoming',title:'Demo Academy – Blue Academy',location:'Field A'},
 {event_id:'training:demo2',event_type:'training',event_date:day(4),event_time:'17:00',event_status:'upcoming',title:tr('Групповая тренировка')+' · U10-A',location:'Field A'},
];
export function seedDemo(reset=false) {
 state = reset ? initState() : restore(); fake.reset();
 const ps=[mk(demoChild.id,'Alex',17),mk('demo-p2','Sam',8),mk('demo-p3','Jo',11),mk('demo-p4','Casey',22,groups[1])];
 // Every account, player, order and event below is fabricated solely for this preview.
 fake.db.users=roles.map(r=>({id:'demo-'+r,club_id:demoClub,is_admin:r==='admin',chosen_role:r}));
 fake.db.clubs=[{id:demoClub,name:'Demo Academy'}];
 fake.db.groups=groups;fake.db.players=ps;
 fake.db.player_guardians=[{player_id:demoChild.id,user_id:'demo-parent',consent_revoked_at:null,players:ps[0]},{player_id:demoChild.id,user_id:'demo-child',consent_revoked_at:null,players:ps[0]}];
 const weekday=(new Date(day()+'T12:00:00Z').getUTCDay()+6)%7+1;
 fake.db.weekly_schedule=groups.flatMap((g,i)=>[weekday, (weekday+1)%7+1,(weekday+3)%7+1].map((w,j)=>({id:`demo-slot-${i}-${j}`,group_id:g.id,weekday:w,starts_at:'17:00:00',ends_at:'18:15:00',kind:'Групповая',location:'Field '+(i?'B':'A')})));
 fake.db.matches=[...Array.from({length:6},(_,i)=>({id:'demo-match-'+i,team:'U10',played_on:day(-3-i*5),opponent:['Blue Academy','Green Academy','Orange Academy'][i%3],goals_for:1+i%3,goals_against:i%2,starts_at:day(-3-i*5)+'T11:00:00'})),{id:'demo-match-next',team:'U10',played_on:day(2),opponent:'Blue Academy',goals_for:null,goals_against:null,starts_at:day(2)+'T11:00:00'}];
 fake.db.match_players=fake.db.matches.slice(0,6).map((m,i)=>({match_id:m.id,player_id:demoChild.id,played:true,goals:i%3===0?1:0,best:i===2,performance_rating:3+i%3,matches:m}));

 fake.db.prices=groups.map(g=>({id:'demo-price-'+g.id,group_id:g.id,amount:120,kind:'subscription',valid_from:day(-100),valid_to:null}));
 fake.db.subscriptions=ps.flatMap(p=>[-1,0,1].map(n=>({id:'demo-sub-'+p.id+'-'+month(n),player_id:p.id,group_id:p.group_id,month:month(n),discount:false,written_off:false})));
 fake.db.club_settings=[{club_id:demoClub,key:'parent_debt_enabled',scope:'club',value:'on'},{club_id:demoClub,key:'equipment.parent_order',scope:'club',value:'on'}];
 fake.db.equipment_catalog=catalog.map(x=>({...x,valid_from:day(-90)})); syncTables();
 fake.rpc.club_profile=()=>[{club_id:demoClub,title:'Demo Academy',short_title:'DEMO ACADEMY',logo_url:null,channel_url:null,admin_chat_url:null,installment_chat_url:null,bot_username:null,invite_code:null,branches:[{name:'Field A',map:null},{name:'Field B',map:null}]}];
 fake.rpc.club_currency=()=>({currency:'GEL',can_change:false,time_zone:'Asia/Tbilisi',can_change_zone:false});
 fake.rpc.club_brand_color=()=>null; fake.rpc.server_now=()=>new Date().toISOString();
 fake.rpc.guardian_coverage=()=>({groups:groups.map(g=>({id:g.id,name:g.name})),players:ps.map(p=>({id:p.id,name:p.full_name,group_id:p.group_id,linked:p.id===demoChild.id}))});
 fake.rpc.my_link_requests=()=>[];fake.rpc.my_pending_consents=()=>[];fake.rpc.child_linked=()=>true;
 fake.rpc.player_photo_get=()=>({photo:null,can_edit:false});
 fake.rpc.player_photo_mask_get=()=>({mask:null,rev:null});
 fake.rpc.points_series_info=({p})=>seriesAndPoints(p).series;
 fake.rpc.points_group_benchmark=()=>({groups:[]});
 fake.rpc.match_rsvp_my_matches=()=>[];fake.rpc.match_tournaments=()=>[];fake.rpc.my_tournaments=()=>[];fake.rpc.player_tournament_ratings=()=>[];
 fake.rpc.player_training_history=({p,p_from,p_to})=>history(p).filter(x=>x.day>=p_from&&x.day<=p_to).sort((a,b)=>b.day.localeCompare(a.day));
 fake.rpc.parent_calendar=({p_from,p_to})=>eventRows().filter(x=>x.event_date>=p_from&&x.event_date<=p_to);
 fake.rpc.parent_calendar_additions=()=>[];fake.rpc.parent_first_attendance=()=>seededDates()[0];fake.rpc.training_absence_days=()=>[];fake.rpc.child_calendar=fake.rpc.parent_calendar;
 fake.rpc.child_quarter_summary=()=>[]; fake.rpc.quarter_notes_list=()=>[];
 fake.rpc.booking_board=()=>dates.map(x=>({kind:x.kind,session_id:x.id,starts_at:day(x.offset)+'T'+x.time+':00',ends_at:day(x.offset)+'T'+x.ends+':00',title:tr(x.title),place:'Field A',capacity:5,amount:x.amount,booked:['Sam Demo',...(state.booked.includes(x.id)?[demoChild.name]:[])],mine:state.booked.includes(x.id)?[{player_id:demoChild.id,name:demoChild.name,paid:false,amount:x.amount}]:[],eligible:[demoChild.id]}));
 fake.rpc.booking_conflicts=()=>[];fake.rpc.booking_info_pending=()=>false;fake.rpc.waitlist_board=()=>[];
 fake.rpc.booking_signup=({s})=>{if(!dates.some(x=>x.id===s))return {error:{message:'demo session unavailable'}};if(!state.booked.includes(s))state.booked.push(s);store();return null;};
 fake.rpc.booking_cancel=({s})=>{state.booked=state.booked.filter(x=>x!==s);store();return null;};
 fake.rpc.group_roster_on_date=({g})=>ps.filter(p=>p.group_id===g);
 fake.rpc.group_absences_on_date=()=>[];fake.rpc.schedule_day_changes_list=()=>[];fake.rpc.ind_roster_list=()=>[];fake.rpc.extra_roster_list=()=>[];
 fake.rpc.open_session=({g,d})=>{const key='ATT|'+d;let s=state.sessions.find(x=>x.group_id===g&&x.source_key===key);if(!s){s={id:`demo-session-${g}-${d}`,group_id:g,source_key:key};state.sessions.push(s);syncTables();store();}return s.id;};
 fake.rpc.mark_attendance=({s,marks})=>{state.attendance=state.attendance.filter(a=>a.session_id!==s).concat(marks.map((a:any)=>({...a,session_id:s})));syncTables();store();return null;};
 fake.rpc.parent_debts=()=>[{player_id:demoChild.id,month:month(),tariff:120,paid:money(demoChild.id,month()),debt:Math.max(0,120-money(demoChild.id,month()))}].filter(x=>x.debt>0);
 fake.rpc.parent_dues_with_payment_status=()=>[...dates.filter(x=>state.booked.includes(x.id)).map(x=>({player_id:demoChild.id,kind:x.kind,title:tr(x.title),on_date:day(x.offset),due:x.amount,paid:0,debt:x.amount,confirmed_paid:0,historical_paid:0})),...state.orders.filter(o=>o.status!=='cancelled').map(o=>({player_id:demoChild.id,kind:'eq',title:o.lines.map((l:any)=>tr(l.kit)).join(', '),on_date:o.ordered_on,due:o.total,paid:0,debt:o.total}))];
 fake.rpc.parent_payment_history=({p_player,p_offset,p_limit})=>({snapshot:'demo',changed:false,rows:state.payments.filter(x=>x.player_id===p_player).sort((a,b)=>b.paid_on.localeCompare(a.paid_on)).slice(p_offset,p_offset+p_limit).map(x=>({kind:'subscription',purpose:null,subscription_month:x.for_month,paid_on:x.paid_on,amount:x.amount,method:x.method}))});

 fake.rpc.owner_report_summary=({p_from,p_to})=>{const received=state.payments.filter(p=>p.paid_on>=p_from&&p.paid_on<=p_to).reduce((s,p)=>s+p.amount,0);return {received,other_income:20,expenses:60,salary_paid:40,salary_accrued:70,salary_balance_end:30,received_by_method:['cash','transfer'].map(m=>({method:m==='cash'?'Наличные':'Перевод',total_sum:state.payments.filter(p=>p.method===m&&p.paid_on>=p_from&&p.paid_on<=p_to).reduce((s,p)=>s+p.amount,0)})).filter(x=>x.total_sum>0),expenses_by_category:[{name:lang()==='en'?'Rent':'Аренда',total_sum:60}],sources_complete:state.complete,net:state.complete?received+20-60-40:null};};
 fake.rpc.owner_report_set_complete=({p_complete})=>{state.complete=Boolean(p_complete);store();return {sources_complete:state.complete};};
 fake.rpc.eq_parent_orders=()=>({enabled:true,orders:state.orders});
 fake.rpc.eq_kit_sizes=()=>catalog.flatMap(k=>['S','M','L'].map((size,sort)=>({kit:k.kit,size,sort})));
 fake.rpc.eq_parent_create_order=({p,lines,insc,num})=>{const id='demo-order-'+state.orders.length;const ls=lines.map((l:any)=>({...l,unit_price:catalog.find(x=>x.kit===l.kit)?.price??0}));const total=ls.reduce((n:number,l:any)=>n+l.quantity*l.unit_price,0);state.orders.push({id,player_id:p,player_name:demoChild.name,status:'new',source:'parent',ordered_on:day(),created_at:day()+'T12:00:00Z',total,paid:0,due:total,bundle_adjustment:0,inscription:insc??null,number:num??null,location:'Field A',cancel_reason:null,can_edit:true,lines:ls,statuses:[{status:'new',at:day()+'T12:00:00Z'}],events:[],payments:[]});store();return {order_id:id,duplicate:false};};
 fake.rpc.eq_parent_cancel_order=({o})=>{state.orders=state.orders.map(x=>x.id===o?{...x,status:'cancelled',can_edit:false,due:0}:x);store();return null;};
 fake.rpc.eq_parent_edit_order=({o,lines,insc,num})=>{state.orders=state.orders.map(x=>{if(x.id!==o)return x;const ls=lines.map((l:any)=>({...l,unit_price:catalog.find(k=>k.kit===l.kit)?.price??0}));const total=ls.reduce((n:number,l:any)=>n+l.quantity*l.unit_price,0);return {...x,lines:ls,total,due:total,inscription:insc??null,number:num??null};});store();return null;};
 // Status/consent/camp/profile mutation RPCs that aren't part of the demo are intentionally not supplied.
 selectRole(state.role);
}
