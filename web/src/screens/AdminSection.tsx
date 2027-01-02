import type { CoachGroup } from '../lib/coach';
import type { TodayMutationActor } from '../lib/todayMutationScope';
import type { SectionId } from '../lib/adminMenu';
import AdminPhotos from './AdminPhotos';
import AdminArticles from './AdminArticles';
import AdminPrices from './AdminPrices';
import Admin from './Admin';
import Camps from './Camps';
import ClubGroups from './ClubGroups';
import ClubEvents from './ClubEvents';
import ClubSettings from './ClubSettings';
import Coaches from './Coaches';
import CoachMatches from './CoachMatches';
import AdminCompetitionMatches from '../ui/AdminCompetitionMatches';
import { useNav } from '../nav';
import Equipment from './Equipment';
import FirstSteps from './FirstSteps';
import Extra from './Extra';
import Group from './Group';
import HomeworkStaff from './HomeworkStaff';
import Individual from './Individual';
import Leads from './Leads';
import MenuSettings from './MenuSettings';
import MissedTrainings from './MissedTrainings';
import Money from './Money';
import NotificationJournal from './NotificationJournal';
import OwnerAccess from './OwnerAccess';
import OwnerExpenses from './OwnerExpenses';
import OwnerPayRates from './OwnerPayRates';
import OwnerDirections from './OwnerDirections';
import CashHandover from './CashHandover';
import OwnerOtherIncome from './OwnerOtherIncome';
import OwnerReport from './OwnerReport';
import OwnerSalaries from './OwnerSalaries';
import ClubExport from './ClubExport';
import OwnerIncome from './OwnerIncome';
import PaymentInfoEditor from './PaymentInfoEditor';
import { VerifiedPlayers, UpcomingBirthdays } from './Players';
import PointsCheck from './PointsCheck';
import PointsStart from './PointsStart';
import Schedule from './Schedule';
import Sessions from './Sessions';
import Stats from './Stats';
import TrainerLog from './TrainerLog';

// Экран раздела администратора: одинаков, лежит ли раздел на нижней панели или в «Еще»
export default function AdminSection({ id, groups, mine, onMenuChanged, onGroupsChanged, canOpenGuardianCoverage = false, previewClubId = null, clubEventActor }: { id: SectionId | 'owner' | 'owner-access' | 'owner-export' | 'owner-expenses' | 'owner-salaries' | 'owner-pay-rates' | 'owner-report' | 'owner-directions' | 'owner-other-income' | 'cash-handover'; groups: CoachGroup[]; mine?: CoachGroup[]; onMenuChanged: () => void; onGroupsChanged?: () => void; canOpenGuardianCoverage?: boolean; previewClubId?: string | null; clubEventActor?: TodayMutationActor }) {
  const nav = useNav();
  // Pinned Matches has its own root; More owns a section entry. Neither a nested
  // match form nor a nested event is a safe place to open the organizer.
  const matchesBase = (nav.root === 'cmatches' && nav.top.screen === 'cmatches') ||
    (nav.root === 'more' && nav.top.screen === 'section' && nav.top.params.id === 'cmatches');
  switch (id) {
    case 'sessions': return <Sessions groups={groups} admin intro={<FirstSteps />} />;
    case 'players': return nav.root === 'more' && nav.entries[1]?.screen === 'section' &&
      nav.entries[1].params.id === 'players' && nav.entries[1].ui['pl.origin'] === 'birthdays'
      ? <UpcomingBirthdays scope={clubEventActor ? { uid: clubEventActor.id, clubId: previewClubId, current: clubEventActor.current, signal: clubEventActor.signal } : undefined} groups={groups} />
      : <VerifiedPlayers />;
    case 'journal': return <NotificationJournal />;
    case 'money': return <Money />;
    case 'cmatches': return <AdminCompetitionMatches admin atBase={matchesBase}>{entry=><CoachMatches groups={groups} mine={mine} admin competitionEntry={entry} isActorCurrent={clubEventActor?.current}/>}</AdminCompetitionMatches>;
    case 'clubevents': return <ClubEvents actor={clubEventActor} />;
    case 'requests': return <Admin canOpenGuardianCoverage={canOpenGuardianCoverage} />;
    case 'ind': return <Individual previewClubId={previewClubId} />;
    case 'extra': return <Extra />;
    case 'schedule': return <Schedule all />;
    case 'equip': return <Equipment />;
    case 'camps': return <Camps />;
    case 'photos': return <AdminPhotos />;
    case 'content': return <AdminArticles />;
    case 'leads': return <Leads historyScope={clubEventActor ? { uid: clubEventActor.id, clubId: previewClubId, current: clubEventActor.current, signal: clubEventActor.signal } : undefined} />;
    case 'stats': return <Stats />;
    case 'tlog': return <TrainerLog />;
    case 'points': return <Group groups={groups} />;
    case 'missed': return <MissedTrainings />; // право проверяет сервер (0391)
    case 'homework': return <HomeworkStaff groups={groups} />;
    case 'coaches': return <Coaches />;
    case 'groups': return <ClubGroups onChanged={onGroupsChanged} trialScope={clubEventActor ? { ...clubEventActor, clubId: previewClubId } : undefined} />; // право проверяет сервер (0421)
    case 'prices': return <AdminPrices />;
    case 'payinfo': return <PaymentInfoEditor />;
    case 'club': return <ClubSettings />;
    case 'pstart': return <PointsStart />;
    case 'pcheck': return <PointsCheck />;
    case 'menu': return <MenuSettings onChanged={onMenuChanged} />;
    case 'owner-access': return <OwnerAccess />; // право проверяет сервер (0421)
    case 'owner-export': return <ClubExport />; // право проверяет сервер (0447)
    case 'owner-expenses': return <OwnerExpenses />; // право проверяет сервер (0250)
    case 'owner-salaries': return <OwnerSalaries />; // право проверяет сервер (0257)
    case 'owner-pay-rates': return <OwnerPayRates />; // право проверяет сервер (0258)
    case 'cash-handover': return <CashHandover />; // права проверяет сервер (0284): администратор видит свои платежи, владелец решает
    case 'owner-other-income': return <OwnerOtherIncome />; // право проверяет сервер (0275)
    case 'owner-directions': return <OwnerDirections />; // право проверяет сервер (0271)
    case 'owner-report': return <OwnerReport />; // право проверяет сервер (0267)
    case 'owner': return <OwnerIncome />; // право проверяет сервер (0242); пункт в «Еще» виден только владельцу
  }
}
