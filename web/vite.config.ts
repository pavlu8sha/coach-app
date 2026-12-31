import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Тесты экранов (npm test): jsdom, вместо Supabase подставляется заглушка в памяти (src/test/fakeSupabase.ts).
export default defineConfig({
  plugins: [react()],
  // Три страницы: приложение (index.html), публичная страница сбора /camp/<имя> (camp.html, Issue #470) и публичная карточка /card/<токен> (card.html, #654)
  build: { rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), camp: fileURLToPath(new URL('./camp.html', import.meta.url)), card: fileURLToPath(new URL('./card.html', import.meta.url)) } } },
  // Модель для «Убрать фон» (lib/cutout.worker.ts): файл с адресом, а не код; поток собирается модулем.
  assetsInclude: ['**/*.onnx'],
  worker: { format: 'es' },
  // Только в тестах: сверка начальных значений миграции с lib/clubInfo читает файл из db/migrations (за пределами web).
  server: process.env.VITEST ? { fs: { allow: ['..'] } } : undefined,
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    alias: [{ find: /^(\.|\.\.)\/(lib\/)?supabase$/, replacement: new URL('./src/test/fakeSupabase.ts', import.meta.url).pathname }],
  },
});
