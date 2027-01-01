import { deferredSection } from '../ui/deferredSection';
import type { CoachGroup } from '../lib/coach';
import type { TodayMutationActor } from '../lib/todayMutationScope';
import type { SectionId } from '../lib/adminMenu';
import Admin from './Admin';
import ClubGroups from './ClubGroups';
import ClubEvents from './ClubEvents';
import CoachMatches from './CoachMatches';
import AdminCompetitionMatches from '../ui/AdminCompetitionMatches';
import { useNav } from '../nav';
import FirstSteps from './FirstSteps';
import Extra from './Extra';
import Group from './Group';
import HomeworkStaff from './HomeworkStaff';
import Individual from './Individual';
import MenuSettings from './MenuSettings';
import MissedTrainings from './MissedTrainings';
import Money from './Money';
import PaymentInfoEditor from './PaymentInfoEditor';
import { VerifiedPlayers } from './Players';
import Schedule from './Schedule';
import Sessions from './Sessions';
import Stats from './Stats';
import TrainerLog from './TrainerLog';

const Camps = deferredSection(() => import('./Camps'), 'Сборы');
const Equipment = deferredSection(() => import('./Equipment'), 'Экипировка');
const Leads = deferredSection(() => import('./Leads'), 'Заявки');
const ClubSettings = deferredSection(() => import('./ClubSettings'), 'Настройки клуба');
const NotificationJournal = deferredSection(() => import('./NotificationJournal'), 'Журнал уведомлений');
const Coaches = deferredSection(() => import('./Coaches'), 'Тренеры');
const AdminPrices = deferredSection(() => import('./AdminPrices'), 'Цены');
const PointsCheck = deferredSection(() => import('./PointsCheck'), 'Сверка баллов');
const PointsStart = deferredSection(() => import('./PointsStart'), 'Старт подсчета баллов');
const CashHandover = deferredSection(() => import('./CashHandover'), 'Передача наличных');
const OwnerAccess = deferredSection(() => import('./OwnerAccess'), 'Доступ');
const OwnerExpenses = deferredSection(() => import('./OwnerExpenses'), 'Расходы');
const OwnerPayRates = deferredSection(() => import('./OwnerPayRates'), 'Ставки');
const OwnerDirections = deferredSection(() => import('./OwnerDirections'), 'Результат по направлениям');
const OwnerOtherIncome = deferredSection(() => import('./OwnerOtherIncome'), 'Прочие поступления');
const OwnerReport = deferredSection(() => import('./OwnerReport'), 'Итоги за период');
const OwnerSalaries = deferredSection(() => import('./OwnerSalaries'), 'Зарплаты');
const ClubExport = deferredSection(() => import('./ClubExport'), 'Выгрузка данных');
const OwnerIncome = deferredSection(() => import('./OwnerIncome'), 'Поступления');
const AdminPhotos = deferredSection(() => import('./AdminPhotos'), 'Фото клуба');
const AdminArticles = deferredSection(() => import('./AdminArticles'), 'Материалы клуба');

// Экран раздела администратора: одинаков, лежит ли раздел на нижней панели или в «Еще»
export default function AdminSection({ id, groups, mine, onMenuChanged, onGroupsChanged, canOpenGuardianCoverage = false, previewClubId = null, clubEventActor }: { id: SectionId | 'owner' | 'owner-access' | 'owner-export' | 'owner-expenses' | 'owner-salaries' | 'owner-pay-rates' | 'owner-report' | 'owner-directions' | 'owner-other-income' | 'cash-handover'; groups: CoachGroup[]; mine?: CoachGroup[]; onMenuChanged: () => void; onGroupsChanged?: () => void; canOpenGuardianCoverage?: boolean; previewClubId?: string | null; clubEventActor?: TodayMutationActor }) {
  const nav = useNav();
  // Pinned Matches has its own root; More owns a section entry. Neither a nested
  // match form nor a nested event is a safe place to open the organizer.
  const matchesBase = (nav.root === 'cmatches' && nav.top.screen === 'cmatches') ||
    (nav.root === 'more' && nav.top.screen === 'section' && nav.top.params.id === 'cmatches');
  switch (id) {
    case 'sessions': return <Sessions groups={groups} admin intro={<FirstSteps />} />;
    case 'players': return <VerifiedPlayers />;
    case 'journal': return <NotificationJournal />;
    case 'money': return <Money />;
    case 'cmatches': return <AdminCompetitionMatches admin atBase={matchesBase}>{entry=><CoachMatches groups={groups} mine={mine} admin competitionEntry={entry}/>}</AdminCompetitionMatches>;
    case 'clubevents': return <ClubEvents actor={clubEventActor} />;
    case 'requests': return <Admin canOpenGuardianCoverage={canOpenGuardianCoverage} />;
    case 'ind': return <Individual previewClubId={previewClubId} />;
    case 'extra': return <Extra />;
    case 'schedule': return <Schedule all />;
    case 'equip': return <Equipment />;
    case 'camps': return <Camps />;
    case 'photos': return <AdminPhotos />;
    case 'content': return <AdminArticles />;
    case 'leads': return <Leads />;
    case 'stats': return <Stats />;
    case 'tlog': return <TrainerLog />;
    case 'points': return <Group groups={groups} />;
    case 'missed': return <MissedTrainings />; // право проверяет сервер (0391)
    case 'homework': return <HomeworkStaff groups={groups} />;
    case 'coaches': return <Coaches />;
    case 'groups': return <ClubGroups onChanged={onGroupsChanged} />; // право проверяет сервер (0421)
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
