import type { ClubProfile } from '../lib/clubProfile';

// Паспорт Kickstart, как его заполняют миграции 0359–0361 (db/tests/rls_club_profile_test.sql, П2).
// setup.ts кладет его в общий кэш перед каждым тестом: экраны Kickstart видят прежние ссылки (Э7).
export const KICKSTART_PROFILE: ClubProfile = {
  clubId: 'club-kickstart',
  title: 'FC KickStart Tbilisi',
  shortTitle: 'FC KickStart',
  logoUrl: '/img/club-logo.jpg',
  channelUrl: 'https://t.me/fc_kickstart_tbs',
  adminChatUrl: 'https://t.me/fc_kickstart_tbs_admin',
  installmentChatUrl: 'https://t.me/coach_siordia',
  botUsername: 'kicksapp',
  inviteCode: null,
  branches: [
    { name: 'Red Garden', map: 'https://www.google.com/maps?q=41.724328,44.755409' },
    { name: 'Ortachala', map: 'https://maps.app.goo.gl/o1VdhsCw8cdAWUq4A' },
    { name: 'Isani', map: 'https://maps.app.goo.gl/cSQRGNk3Ug1UBedx8' },
  ],
};

/** Ответ club_profile() для Kickstart (строка базы). */
export const KICKSTART_ROW = {
  club_id: KICKSTART_PROFILE.clubId,
  title: KICKSTART_PROFILE.title,
  short_title: KICKSTART_PROFILE.shortTitle,
  logo_url: KICKSTART_PROFILE.logoUrl,
  channel_url: KICKSTART_PROFILE.channelUrl,
  admin_chat_url: KICKSTART_PROFILE.adminChatUrl,
  installment_chat_url: KICKSTART_PROFILE.installmentChatUrl,
  branches: KICKSTART_PROFILE.branches,
  bot_username: KICKSTART_PROFILE.botUsername,
  invite_code: KICKSTART_PROFILE.inviteCode,
  time_zone: 'Asia/Tbilisi',
  updated_at: '2026-12-21T09:00:00Z',
};
