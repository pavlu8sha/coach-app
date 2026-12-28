const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { capture } = require('./capture.cjs');
let browser, output;
before(async () => {
  output = await fs.mkdtemp(path.join(os.tmpdir(), 'coach-test-'));
  browser = await chromium.launch({executablePath:process.env.CHROME_BIN});
});
after(async () => {
  await browser?.close();
  await fs.rm(output, { recursive:true, force:true });
});
const cases = {
  admin: ['Игроки','Еще','Еще','Мероприятия'],
  coach: ['Отметки','Группа','Мой профиль','Мои группы'],
  parent: ['Оплата','Профиль','Профиль','Мои дети'],
};
async function scenario(role, mode = '') {
  const page = await browser.newPage();
  try {
    const [first, hub, title, label] = cases[role];
    const row = '<button class="ks-row" type="button" onclick="go()"><span class="ks-row-main"><span class="ks-row-title">' + label + '</span><span class="ks-row-sub">private-fixture</span></span></button>';
    const rows = mode === 'duplicate' ? row.repeat(2) : mode === 'hidden' ? row.replace('<button','<button hidden') : row;
    const content = role === 'admin' ? '<div><p class="ks-label">Клуб</p>' + rows + '</div>' : rows;
    const html = `<meta charset="utf-8"><main class="page"></main>
    <button onclick="bad++">${label}</button>
    <nav class="ks-bottomnav"><div>
      <button type="button" aria-current="page"><span>${first}</span></button>
      <button type="button" onclick="${role === 'coach' ? 'roster' : 'menu'}()"><span>${hub}</span></button>
    </div></nav>
    <script>
      let bad=0, clicks=0;
      const main=document.querySelector('main');
      function roster(){
        document.querySelector('[aria-current]').removeAttribute('aria-current');
        document.querySelector('nav button:last-child').setAttribute('aria-current','page');
        main.className='page ks-group-roster';
        main.innerHTML='<h1>Группа</h1><div><button type="button" class="ks-row" onclick="menu()"><span class="ks-row-main"><span class="ks-row-title">Мой профиль</span></span></button></div>';
      }
      function menu(){
        document.querySelector('[aria-current]').removeAttribute('aria-current');
        document.querySelector('nav button:last-child').setAttribute('aria-current','page');
        main.className='page ${role === 'admin' ? 'ks-menu' : ''}';
        main.innerHTML='${role==='coach' ? '<button type="button" class="ks-back" onclick="roster()">Назад</button>' : ''}<h1>${title}</h1>${content}<button type="button" class="ks-row" onclick="bad++"><span class="ks-row-main"><span class="ks-row-title">Удалить</span></span></button>';
      }
      function go(){
        clicks++;
        if ('${mode}'==='navigate') {location.href='/changed';return;}
        main.className='page';
        main.innerHTML='<h1>${mode === 'wrong' ? 'Создание' : label}</h1>${role==='admin'?'<div>':''}<button type="button" class="ks-back" onclick="menu()">${role === 'admin' ? 'Еще' : 'Назад'}</button>';
      }
    </script>`;
    const fixture = mode === 'manual' ? html.replace(/<button type="button" class="ks-back" onclick="menu\(\)">Назад<\/button>/g, '') : html;
    await page.route('https://app.test/**', r => r.fulfill({contentType:'text/html',body:fixture}));
    const iframe = '<iframe style="border:none" width="390" height="500" src="https://app.test/?private-fixture"></iframe>';
    await page.setContent('<iframe></iframe>' + iframe.repeat(mode === 'missing' ? 0 : mode === 'two' ? 2 : 1));
    let returns = 0;
    const manualBack = async () => {
      returns++;
      await page.frames()[2].evaluate(() => menu());
    };
    const result = await capture(page,{ manualBack, role:mode === 'role' ? 'coach' : role, host:'app.test',output, timeout:500 });
    assert.equal(returns, mode === 'manual' ? 1 : 0);
    for (const file of await fs.readdir(result.dir)) {
      const bytes = await fs.readFile(path.join(result.dir,file));
      if (file.endsWith('.png')) assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[390,500]);
      else assert.doesNotMatch(bytes.toString(),/private-fixture|https:|Удалить/);
    }
    if (!['missing','navigate'].includes(mode)) {
      const counts = await page.frames()[2].evaluate(() => [bad,clicks]);
      assert.deepEqual(counts,[0, !mode || mode==='manual' || mode==='wrong' ? 1 : 0]);
    }
    return result;
  } finally { await page.close(); }
}
for (const role of Object.keys(cases)) test(role, async () => {
  const {report,dir} = await scenario(role);
  assert.equal(report.status,'complete', JSON.stringify(report));
  assert.deepEqual(report.screens.map(s=>s.title),[...new Set(cases[role])]);
  const diagnostics = JSON.parse(await fs.readFile(path.join(dir,'menu-diagnostics.json')));
  assert.equal(diagnostics.items[0].text,cases[role][3]);
  if (role === 'admin') assert.notEqual((await scenario(role)).dir,dir);
});
test('parent: Telegram back is manual and verified',async () => {
  assert.equal((await scenario('parent','manual')).report.status,'complete');
});
for (const [mode,reason] of Object.entries({ duplicate:'ambiguous',hidden:'hidden',wrong:'unexpected-screen',
  missing:'no-frame',two:'multiple-frames',role:'role-mismatch',navigate:'frame-changed' })) {
  test(mode,async () => {
    const {report} = await scenario('admin',mode);
    assert.equal(report.reason,reason);
    assert.equal(report.status,'stopped');
    assert.ok(report.screens.length <= 2);
  });
}
