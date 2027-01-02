import { lazy, Suspense, useState, type ComponentType } from 'react';
import { tr } from '../i18n';
import { Failure, Loading } from './LoadState';

// Only defer code. React mounts a fresh screen with its usual access checks.
// A failed import needs a new lazy instance on retry.
export function deferredSection(load: () => Promise<{ default: ComponentType }>, title?: string) {
  return function DeferredSection() {
    const create = (): ComponentType => lazy(() => load().catch(() => ({
      default: () => (
        <Failure title={tr('Не удалось загрузить данные')}
          text={tr('Проверьте соединение и попробуйте еще раз.')}
          onRetry={() => setScreen(create)} />
      ),
    })));
    const [Screen, setScreen] = useState(create);
    return <Suspense fallback={<Loading title={title ? tr(title) : undefined} />}><Screen /></Suspense>;
  };
}
