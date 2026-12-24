// Согласие родителя и правила обработки персональных данных FC Kickstart.
// Текст взят из документа «Правила обработки персональных данных и согласие на фото/видеосъемку в FC Kickstart»,
// подготовленного юристом клуба (передан владельцем 2026-11-02). Правок по существу нет: убраны только служебная
// ссылка-сноска в §9 и список источников §14.
// Версии (миграция 0285): lawyer-2026-11-v1 — исходный текст; lawyer-2026-11-v2 — тот же русский текст без буквы «е с точками»
// (по смыслу не менялся); lawyer-2026-11-v2-en — английский перевод. Версия у каждого языка своя: в базе видно, какой текст видел родитель.
// При правке текста меняйте версию и добавьте ее в таблицу consent_versions (миграция), иначе база отклонит запрос.
// Прежние версии остаются действующими: уже данные согласия повторно не запрашиваются.
import { isOwnContentBot, tmeHandle, type ClubProfile } from './clubProfile';

export type Lang = 'ru' | 'en';

export const CONSENT_VERSIONS: Record<Lang, string> = { ru: 'lawyer-2026-11-v2', en: 'lawyer-2026-11-v2-en' };

// Блок раздела: строка — абзац, массив строк — маркированный список.
export type RuleBlock = string | string[];
export type RuleSection = { h: string; blocks: RuleBlock[] };

const TITLE = 'Правила обработки персональных данных и согласие на фото/видеосъемку в FC Kickstart';

const INTRO = [
  'Настоящие правила определяют порядок обработки персональных данных детей и их родителей/законных представителей в рамках участия в тренировках, матчах, сборах, мероприятиях и других активностях футбольного клуба FC Kickstart.',
  'Передавая данные ребенка и подтверждая согласие, родитель или законный представитель подтверждает, что ознакомился с настоящими правилами и дает согласие на обработку персональных данных в указанных ниже целях.',
];

const SECTIONS: RuleSection[] = [
  {
    h: '1. Кто обрабатывает данные',
    blocks: [
      'Персональные данные обрабатываются футбольным клубом FC Kickstart.',
      'Контакт для вопросов по обработке данных:',
      'Instagram / Telegram: @fc_kickstart_tbs',
      'Телефон: +995 599 85 78 25',
      'Email: fc.kickstart.tbs@gmail.com',
    ],
  },
  {
    h: '2. Какие данные мы можем собирать',
    blocks: [
      'FC Kickstart может собирать и обрабатывать следующие данные:',
      'Данные ребенка: имя и фамилия, дата рождения, возрастная группа, футбольная группа / команда, информация о посещаемости тренировок, спортивные показатели и игровой прогресс, фото- и видеоматериалы с тренировок, матчей, сборов и мероприятий, информация, необходимая для участия в тренировочном процессе, матчах, сборах и клубных мероприятиях.',
      'Данные родителя или законного представителя: имя и фамилия, номер телефона, Telegram / WhatsApp / другой контакт для связи, данные, необходимые для коммуникации по тренировкам, оплатам, расписанию, мероприятиям и организационным вопросам.',
      'Дополнительные данные: в отдельных случаях клуб может запрашивать дополнительную информацию, если она необходима для безопасности ребенка, участия в сборах, выездных мероприятиях или других клубных активностях.',
    ],
  },
  {
    h: '3. Для каких целей обрабатываются данные',
    blocks: [
      'FC Kickstart обрабатывает персональные данные для следующих целей:',
      [
        'регистрация ребенка в клубе;',
        'распределение ребенка по группе или команде;',
        'организация тренировочного процесса;',
        'ведение расписания, посещаемости и клубной коммуникации;',
        'информирование родителей о тренировках, матчах, сборах, оплатах и изменениях;',
        'организация матчей, турниров, сборов и мероприятий;',
        'анализ спортивного прогресса ребенка;',
        'обеспечение безопасности и порядка во время тренировок и мероприятий;',
        'подготовка клубного фото- и видеоконтента;',
        'публикация материалов в Telegram, Instagram, YouTube, на сайте клуба и других официальных каналах FC Kickstart;',
        'создание клубной истории, отчетов, анонсов, разборов, лучших голов, MVP, матчевых обзоров и других материалов, связанных с деятельностью клуба.',
      ],
    ],
  },
  {
    h: '4. Фото- и видеосъемка',
    blocks: [
      'Родитель или законный представитель дает согласие на фото- и видеосъемку ребенка во время:',
      ['тренировок;', 'матчей;', 'турниров;', 'сборов;', 'мастер-классов;', 'клубных мероприятий;', 'награждений;', 'командных активностей.'],
      'Фото- и видеоматериалы могут использоваться FC Kickstart для:',
      [
        'публикаций в социальных сетях клуба;',
        'Telegram-канала и родительских чатов;',
        'Instagram Reels, Stories и постов;',
        'YouTube-видео;',
        'рекламных и информационных материалов клуба;',
        'презентаций, отчетов и партнерских материалов;',
        'демонстрации тренировочного процесса, матчей, атмосферы клуба и развития игроков.',
      ],
      'FC Kickstart не использует фото- и видеоматериалы ребенка в унизительном, оскорбительном, дискредитирующем или вредящем репутации ребенка контексте.',
    ],
  },
  {
    h: '5. Публикация имени ребенка',
    blocks: [
      'В клубных материалах FC Kickstart может указывать:',
      ['имя ребенка;', 'фамилию ребенка;', 'возрастную группу;', 'команду;', 'спортивные достижения: голы, MVP, лучший игрок недели/месяца, участие в матчах, турнирах и сборах.'],
      'Например: лучший игрок недели — Parfenov-Broytman Mika, U10-A.',
      'Такая информация используется только в контексте спортивной и клубной деятельности.',
    ],
  },
  {
    h: '6. Где могут публиковаться материалы',
    blocks: [
      'Материалы с участием ребенка могут быть опубликованы в официальных каналах FC Kickstart:',
      ['Instagram;', 'Telegram;', 'YouTube;', 'сайт клуба, если он используется;', 'рекламные макеты клуба;', 'презентации клуба;', 'партнерские публикации, связанные с деятельностью FC Kickstart.'],
    ],
  },
  {
    h: '7. Передача данных третьим лицам',
    blocks: [
      'FC Kickstart не передает персональные данные детей и родителей третьим лицам.',
      'Данные могут быть переданы только в случаях, когда это необходимо для организации клубной деятельности, например:',
      [
        'тренерам клуба;',
        'администраторам клуба;',
        'организаторам турниров;',
        'партнерам, участвующим в организации сборов или мероприятий;',
        'фотографам, видеографам и дизайнерам, работающим с клубным контентом;',
        'техническим сервисам, используемым для хранения данных, рассылок, форм регистрации и коммуникации.',
      ],
      'Передача данных осуществляется только в объеме, необходимом для конкретной цели.',
    ],
  },
  {
    h: '8. Хранение данных',
    blocks: [
      'FC Kickstart хранит данные столько, сколько это необходимо для: участия ребенка в клубе, ведения клубной истории, выполнения организационных задач, подтверждения согласий и защиты прав и законных интересов клуба, ребенка и родителей.',
      'После прекращения участия ребенка в клубе родитель или законный представитель может направить запрос на удаление или ограничение обработки данных, если дальнейшее хранение не требуется по законным основаниям.',
    ],
  },
  {
    h: '9. Права родителя или законного представителя',
    blocks: [
      'Родитель или законный представитель имеет право:',
      [
        'узнать, какие данные ребенка обрабатываются;',
        'запросить исправление неточных данных;',
        'отозвать согласие на обработку данных;',
        'отозвать согласие на публикацию фото- и видеоматериалов;',
        'запросить удаление данных, если нет законных оснований для их дальнейшего хранения;',
        'задать вопрос по обработке данных.',
      ],
      'По закону Грузии субъект данных имеет право отозвать согласие в любое время; после такого запроса обработка должна быть прекращена и/или данные должны быть удалены или уничтожены в установленные сроки, если нет другого законного основания для обработки.',
    ],
  },
  {
    h: '10. Как отозвать согласие',
    blocks: [
      'Чтобы отозвать согласие, родитель или законный представитель может написать в FC Kickstart:',
      'Telegram / Instagram: @fc_kickstart_tbs',
      'Телефон: +995 599 85 78 25',
      'Email: fc.kickstart.tbs@gmail.com',
      'В сообщении нужно указать: имя и фамилию ребенка, группу / команду, что именно нужно ограничить или удалить: данные, фото, видео, публикации, использование в рекламе и т.д.',
      'Важно: отзыв согласия не всегда означает автоматическое удаление уже опубликованных материалов из всех источников, если они были опубликованы до отзыва согласия, но FC Kickstart обязуется рассмотреть запрос и принять разумные меры для ограничения дальнейшего использования таких материалов.',
    ],
  },
  {
    h: '11. Безопасность данных',
    blocks: [
      'FC Kickstart принимает разумные меры для защиты персональных данных от:',
      ['несанкционированного доступа;', 'случайной потери;', 'неправомерного использования;', 'распространения без необходимости;', 'обработки не по заявленным целям.'],
      'Доступ к данным имеют только лица, которым это необходимо для выполнения клубных, тренировочных, административных или организационных задач.',
    ],
  },
  {
    h: '12. Особые условия по детям',
    blocks: [
      'FC Kickstart учитывает, что данные ребенка требуют повышенной защиты.',
      'Клуб обязуется:',
      [
        'использовать данные ребенка только в рамках клубной и спортивной деятельности;',
        'не публиковать материалы, которые могут навредить ребенку;',
        'не использовать изображения ребенка в неподходящем или унизительном контексте;',
        'учитывать интересы ребенка при создании и публикации контента.',
      ],
    ],
  },
  {
    h: '13. Подтверждение согласия',
    blocks: [
      'Подтверждая согласие в форме регистрации, Telegram-боте, анкете или другим способом, родитель или законный представитель подтверждает:',
      [
        '1. Я являюсь родителем или законным представителем ребенка.',
        '2. Я даю согласие FC Kickstart на обработку персональных данных моего ребенка.',
        '3. Я даю согласие на фото- и видеосъемку ребенка во время тренировок, матчей, сборов и мероприятий.',
        '4. Я разрешаю FC Kickstart использовать фото, видео, имя, фамилию, возрастную группу и спортивные достижения ребенка в официальных клубных материалах.',
        '5. Я понимаю, что могу отозвать согласие, направив письменный запрос в FC Kickstart.',
        '6. Я ознакомился/ознакомилась с настоящими правилами обработки персональных данных.',
      ],
    ],
  },
];

// Английская версия: перевод русского текста выше без изменений по смыслу (2026-12-11, PR по задаче «Английский текст согласия»).
// Юристом клуба не проверялась. Своих условий в перевод не добавлено (в том числе оговорки «при расхождении действует русский текст»).
const TITLE_EN = 'Personal Data Processing Rules and Consent to Photo/Video Recording at FC Kickstart';

const INTRO_EN = [
  'These rules set out how the personal data of children and their parents/legal guardians is processed in connection with participation in training sessions, matches, camps, events and other activities of FC Kickstart football club.',
  "By providing the child's data and confirming consent, the parent or legal guardian confirms that they have read these rules and consent to the processing of personal data for the purposes stated below.",
];

const SECTIONS_EN: RuleSection[] = [
  {
    h: '1. Who processes the data',
    blocks: [
      'Personal data is processed by FC Kickstart football club.',
      'Contact for questions about data processing:',
      'Instagram / Telegram: @fc_kickstart_tbs',
      'Phone: +995 599 85 78 25',
      'Email: fc.kickstart.tbs@gmail.com',
    ],
  },
  {
    h: '2. What data we may collect',
    blocks: [
      'FC Kickstart may collect and process the following data:',
      "Child's data: first and last name, date of birth, age group, football group / team, training attendance, sports performance and playing progress, photos and videos from training sessions, matches, camps and events, and information needed to take part in training, matches, camps and club events.",
      "Data of the parent or legal guardian: first and last name, phone number, Telegram / WhatsApp / other contact, and data needed for communication about training sessions, payments, the schedule, events and organisational matters.",
      "Additional data: in some cases the club may request additional information if it is needed for the child's safety, participation in camps, away events or other club activities.",
    ],
  },
  {
    h: '3. Purposes of data processing',
    blocks: [
      'FC Kickstart processes personal data for the following purposes:',
      [
        'registering the child with the club;',
        'assigning the child to a group or team;',
        'organising the training process;',
        'keeping the schedule, attendance records and club communication;',
        'informing parents about training sessions, matches, camps, payments and changes;',
        'organising matches, tournaments, camps and events;',
        "analysing the child's sports progress;",
        'ensuring safety and order during training sessions and events;',
        'preparing club photo and video content;',
        'publishing materials on Telegram, Instagram, YouTube, the club website and other official FC Kickstart channels;',
        "creating club history, reports, announcements, match analyses, best goals, MVP, match reviews and other materials related to the club's activities.",
      ],
    ],
  },
  {
    h: '4. Photo and video recording',
    blocks: [
      'The parent or legal guardian consents to the child being photographed and filmed during:',
      ['training sessions;', 'matches;', 'tournaments;', 'camps;', 'master classes;', 'club events;', 'award ceremonies;', 'team activities.'],
      'FC Kickstart may use photos and videos for:',
      [
        "posts on the club's social media;",
        'the Telegram channel and parent chats;',
        'Instagram Reels, Stories and posts;',
        'YouTube videos;',
        'club advertising and information materials;',
        'presentations, reports and partner materials;',
        'showing the training process, matches, the club atmosphere and player development.',
      ],
      "FC Kickstart does not use photos or videos of the child in a humiliating, offensive or discrediting context, or in a context that harms the child's reputation.",
    ],
  },
  {
    h: "5. Publication of the child's name",
    blocks: [
      'In club materials FC Kickstart may state:',
      ["the child's first name;", "the child's last name;", 'age group;', 'team;', 'sports achievements: goals, MVP, best player of the week/month, participation in matches, tournaments and camps.'],
      'For example: best player of the week — Parfenov-Broytman Mika, U10-A.',
      'This information is used only in the context of sports and club activities.',
    ],
  },
  {
    h: '6. Where materials may be published',
    blocks: [
      'Materials featuring the child may be published on official FC Kickstart channels:',
      ['Instagram;', 'Telegram;', 'YouTube;', 'the club website, if used;', 'club advertising layouts;', 'club presentations;', "partner publications related to FC Kickstart's activities."],
    ],
  },
  {
    h: '7. Transfer of data to third parties',
    blocks: [
      'FC Kickstart does not transfer the personal data of children and parents to third parties.',
      'Data may be transferred only when this is necessary to organise club activities, for example to:',
      [
        'club coaches;',
        'club administrators;',
        'tournament organisers;',
        'partners involved in organising camps or events;',
        'photographers, videographers and designers working on club content;',
        'technical services used for data storage, mailings, registration forms and communication.',
      ],
      'Data is transferred only to the extent necessary for the specific purpose.',
    ],
  },
  {
    h: '8. Data storage',
    blocks: [
      "FC Kickstart keeps data for as long as necessary for: the child's participation in the club, keeping club history, carrying out organisational tasks, confirming consents, and protecting the rights and legitimate interests of the club, the child and the parents.",
      "After the child stops taking part in the club, the parent or legal guardian may send a request to delete the data or restrict its processing, if further storage is not required on legal grounds.",
    ],
  },
  {
    h: '9. Rights of the parent or legal guardian',
    blocks: [
      'The parent or legal guardian has the right to:',
      [
        "find out what data about the child is processed;",
        'request correction of inaccurate data;',
        'withdraw consent to data processing;',
        'withdraw consent to the publication of photos and videos;',
        'request deletion of the data if there are no legal grounds for keeping it further;',
        'ask a question about data processing.',
      ],
      'Under the law of Georgia, the data subject has the right to withdraw consent at any time; after such a request, processing must stop and/or the data must be deleted or destroyed within the established time limits, unless there is another legal basis for processing.',
    ],
  },
  {
    h: '10. How to withdraw consent',
    blocks: [
      'To withdraw consent, the parent or legal guardian may write to FC Kickstart:',
      'Telegram / Instagram: @fc_kickstart_tbs',
      'Phone: +995 599 85 78 25',
      'Email: fc.kickstart.tbs@gmail.com',
      "The message should state: the child's first and last name, group / team, and what exactly should be restricted or deleted: data, photos, videos, publications, use in advertising, etc.",
      'Important: withdrawing consent does not always mean that materials already published are automatically removed from all sources if they were published before consent was withdrawn, but FC Kickstart undertakes to consider the request and take reasonable steps to limit further use of such materials.',
    ],
  },
  {
    h: '11. Data security',
    blocks: [
      'FC Kickstart takes reasonable measures to protect personal data against:',
      ['unauthorised access;', 'accidental loss;', 'misuse;', 'unnecessary disclosure;', 'processing for purposes other than those stated.'],
      'Only people who need the data to carry out club, training, administrative or organisational tasks have access to it.',
    ],
  },
  {
    h: '12. Special conditions for children',
    blocks: [
      "FC Kickstart recognises that children's data requires enhanced protection.",
      'The club undertakes to:',
      [
        "use the child's data only within club and sports activities;",
        'not publish materials that may harm the child;',
        "not use images of the child in an inappropriate or humiliating context;",
        "take the child's interests into account when creating and publishing content.",
      ],
    ],
  },
  {
    h: '13. Confirmation of consent',
    blocks: [
      'By confirming consent in the registration form, the Telegram bot, a questionnaire or in any other way, the parent or legal guardian confirms:',
      [
        '1. I am the parent or legal guardian of the child.',
        "2. I consent to FC Kickstart processing my child's personal data.",
        '3. I consent to the child being photographed and filmed during training sessions, matches, camps and events.',
        "4. I allow FC Kickstart to use the child's photos, videos, first name, last name, age group and sports achievements in official club materials.",
        '5. I understand that I can withdraw my consent by sending a written request to FC Kickstart.',
        '6. I have read these personal data processing rules.',
      ],
    ],
  },
];

export type ConsentText = {
  version: string;
  heading: string;
  title: string;
  intro: string[];
  sections: RuleSection[];
  checkbox: string;
  agree: [string, string, string];
};

const RU: ConsentText = {
  version: CONSENT_VERSIONS.ru,
  heading: 'Политика конфиденциальности',
  title: TITLE,
  intro: INTRO,
  sections: SECTIONS,
  checkbox: 'Я прочитал(а) и согласен(на)',
  agree: ['Отправляя запрос, я соглашаюсь с ', 'правилами обработки персональных данных', ' и подтверждаю пункты раздела 13.'],
};

const EN: ConsentText = {
  version: CONSENT_VERSIONS.en,
  heading: 'Privacy policy',
  title: TITLE_EN,
  intro: INTRO_EN,
  sections: SECTIONS_EN,
  checkbox: 'I have read and agree',
  agree: ['By sending the request, I agree to the ', 'personal data processing rules', ' and confirm the statements in section 13.'],
};

export const CONSENT: Record<Lang, ConsentText> = { ru: RU, en: EN };

// Другие клубы (#1236 этап 4, Т2): тот же порядок обработки данных, но от имени своего клуба. Название и чат администратора
// из паспорта; телефона, почты и примера с именем игрока Kickstart нет. Версия своя (consent_versions, миграция 0387).
// Юристом для других клубов текст не проверялся.
export const CLUB_CONSENT_VERSIONS: Record<Lang, string> = { ru: 'club-2026-12-v1', en: 'club-2026-12-v1-en' };
const KICKSTART_ONLY = /^(Телефон|Phone|Email): |^(Например: лучший игрок|For example: best player)/;
const KICKSTART_CONTACT = /@fc_kickstart_tbs/;
const GEORGIAN_LAW = /^(По закону Грузии с|Under the law of Georgia, t)/;

function clubConsent(club: ClubProfile, l: Lang): ConsentText {
  const contact = club.adminChatUrl
    ? `Telegram: ${tmeHandle(club.adminChatUrl) ?? club.adminChatUrl}`
    : l === 'en' ? 'Club administrator' : 'Администратор клуба';
  // страна другого клуба неизвестна, поэтому закон Грузии из текста Kickstart не называем; само право отзыва остается
  const own = (s: string) => (KICKSTART_CONTACT.test(s) ? contact : s.replace(GEORGIAN_LAW, m => (m.startsWith('По') ? 'С' : 'T')).replaceAll('FC Kickstart', () => club.title));
  const src = CONSENT[l];
  return {
    ...src,
    version: CLUB_CONSENT_VERSIONS[l],
    title: own(src.title),
    intro: src.intro.map(own),
    sections: src.sections.map(sec => ({
      h: own(sec.h),
      blocks: sec.blocks.filter(b => typeof b !== 'string' || !KICKSTART_ONLY.test(b)).map(b => (typeof b === 'string' ? own(b) : b.map(own))),
    })),
  };
}

/** Текст согласия клуба; без загруженного паспорта null: согласие на чужой текст дать нельзя. */
export function consentFor(club: ClubProfile | null, l: Lang): ConsentText | null {
  if (!club) return null;
  return isOwnContentBot(club.botUsername) ? CONSENT[l] : clubConsent(club, l);
}
