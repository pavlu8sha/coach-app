import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { imports, graph, added } from './screen-imports.mjs';

test('literal imports include types, re-exports and lazy screens, ignoring comments and text', () => {
  assert.deepEqual(imports('A.tsx', `
    import type { A } from './A';
    export * from './B';
    const C = lazy(() => import('./C'));
    type D = import('./D').D;
    const E = require('./E');
    // import './unused'
    const label = "import './unused'";
  `), ['./A', './B', './C', './D', './E']);
});

test('resolve aliases, collapse duplicate edges and exclude tests and shared targets', t => {
  const dir = mkdtempSync(join(tmpdir(), 'screen-map-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ['screens', 'lib', 'ui']) mkdirSync(join(dir, 'src', folder), { recursive: true });
  const write = (path, body) => writeFileSync(join(dir, path), body);
  write('tsconfig.json', JSON.stringify({
    include: ['src'], compilerOptions: { jsx: 'react-jsx', paths: { '@/*': ['./src/*'] } },
  }));
  write('src/screens/A.tsx', "import './B'; import '@/screens/B'; import '../lib/shared'");
  write('src/screens/B.tsx', 'export {}');
  write('src/screens/B.test.tsx', "import './A'");
  write('src/lib/shared.ts', 'export {}');
  write('src/ui/card.ts', "export * from '../screens/A'");
  assert.deepEqual(graph(dir), { screens: 2, edges: {
    'screens/A.tsx': ['screens/B.tsx'], 'ui/card.ts': ['screens/A.tsx'],
  } });
});

test('a removed dependency cannot offset a new one', () => {
  assert.deepEqual(added({ A: ['B', 'C'] }, { A: ['B', 'D'] }), ['A -> C']);
  assert.deepEqual(added({}, { A: ['B'] }), []);
});
