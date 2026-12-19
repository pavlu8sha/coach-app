import './webCrypto.js';
import { resetCampPayKeys } from '../lib/campPay';
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { fake } from './fakeSupabase';
import { dirtyGuard, resetDetachedNav } from '../nav';
import { resetTgUsernameSync } from '../lib/tgUsername';
import { resetPointsCache } from '../screens/PointsLedger';
import { resetParentEquipmentCache } from '../screens/ParentEquipment';
import { resetAttentionCache } from '../screens/Attention';
import { resetMyKidsCache } from '../screens/MyKids';
import { resetProgressCache } from '../screens/PlayerProgress';
import { resetClubEventsCache } from '../screens/ClubEvents';
import { resetOwnerAccess } from '../lib/ownerAccess';
import { resetOwnerRequestKeys } from '../lib/ownerRequestKey';

beforeEach(() => {
  fake.reset();
  resetCampPayKeys();
  resetDetachedNav();
  dirtyGuard.reset();
  localStorage.clear();
  resetTgUsernameSync();
  resetPointsCache();
  resetParentEquipmentCache();
  resetAttentionCache();
  resetMyKidsCache();
  resetProgressCache();
  resetClubEventsCache();
  resetOwnerAccess();
  resetOwnerRequestKeys();
  document.documentElement.removeAttribute('data-theme');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
