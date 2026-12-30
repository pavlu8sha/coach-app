// Synthetic demonstration only. Never imported by App and never calls network.
// Behavior is illustrative until Claude supplies the accepted live contract.
import type { CompetitionInvitationAdapter, CompetitionCard, CompetitionDraft, CompetitionTerms, FamilyInvite, InvitationPreview, InviteChild, OrganizerData } from '../screens/CompetitionInvitations';

const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
export const mockChildren: InviteChild[] = [
  { id:'synthetic-a',name:'Demo Player A',group:'U10 A',connected:true },
  { id:'synthetic-b',name:'Demo Player B',group:'U11 B',connected:true },
  { id:'synthetic-c',name:'Demo Player C',group:'U10 A',connected:false },
];
export const mockTerms: CompetitionTerms = { title:'Winter Demo Cup',kind:'cup',startOn:'2027-01-16',endOn:'2027-01-17',place:'Demo Pitch',description:'Demo arrival and participation conditions',amount:'25',currency:'GEL',deadline:'2027-01-14T18:00' };
const initial: CompetitionCard = { id:'synthetic-competition',tournamentId:'synthetic-tournament',terms:mockTerms,version:1,state:'active',
  rows:mockChildren.map((child, i)=>({child,answer:i===0?'yes':i===1?'no':null,at:i<2?'2027-01-06T17:00':null,history:[]})) };

export function createCompetitionInvitationMock({ empty = false, expired = false }: {empty?:boolean;expired?:boolean} = {}): CompetitionInvitationAdapter {
  let events: CompetitionCard[] = empty?[]:[copy(initial)];
  let counter=0;
  const changed=(a:CompetitionTerms,b:CompetitionTerms)=>(['startOn','endOn','place','description','amount'] as const).some(k=>a[k]!==b[k]);
  const familyRows=():FamilyInvite[]=>events.flatMap(c=>c.rows.filter(r=>r.child.id==='synthetic-a'||r.child.id==='synthetic-b').map(r=>({
    id:c.id+'::'+r.child.id,childName:r.child.name,terms:c.terms,version:c.version,answer:r.answer,at:r.at,history:r.history,
    canReply:!expired&&c.state==='active',state:c.state,
  })));
  return {
    async organizer():Promise<OrganizerData>{return copy({tournaments:[{id:'synthetic-tournament',terms:mockTerms}],children:mockChildren,cards:events});},
    async preview(draft:CompetitionDraft):Promise<InvitationPreview>{const old=events.find(c=>c.id===draft.id);return copy({draft,children:mockChildren.filter(c=>draft.selected.includes(c.id)),materialChange:old?changed(old.terms,draft.terms):false,oldTerms:old?.terms??null});},
    async publish(preview:InvitationPreview):Promise<CompetitionCard>{
      const d=preview.draft,old=events.find(c=>c.id===d.id),reset=old?changed(old.terms,d.terms):false;
      const c:CompetitionCard={id:old?.id??'synthetic-new-'+(++counter),tournamentId:d.tournamentId,terms:copy(d.terms),version:old?old.version+(reset?1:0):1,state:'active',
        rows:preview.children.map(child=>{const prev=old?.rows.find(r=>r.child.id===child.id);return {child,answer:reset?null:prev?.answer??null,at:reset?null:prev?.at??null,
          history:reset&&prev?[...prev.history,{version:old!.version,answer:prev.answer,at:prev.at}]:prev?.history??[]};})};
      events=[...events.filter(x=>x.id!==c.id),c];return copy(c);
    },
    async family(){return copy(familyRows());},
    async reply(invite,answer){const current=familyRows().find(r=>r.id===invite.id);if(!current?.canReply)throw new Error('Synthetic response unavailable');
      const c=events.find(e=>e.rows.some(r=>e.id+'::'+r.child.id===invite.id))!;
      const row=c.rows.find(r=>c.id+'::'+r.child.id===invite.id)!;
      if(row.answer!==null&&row.answer!==answer)row.history=[...row.history,{version:c.version,answer:row.answer,at:row.at}];
      row.answer=answer;row.at='2027-01-06T18:00';return copy(familyRows().find(r=>r.id===invite.id)!);
    },
  };
}
