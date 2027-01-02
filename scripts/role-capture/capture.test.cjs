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
      <button type="button" onclick="menu()"><span>${hub}</span></button>
    </div></nav>
    <script>
      let bad=0, clicks=0;
      const main=document.querySelector('main');
      function menu(){
        document.querySelector('[aria-current]').removeAttribute('aria-current');
        document.querySelector('nav button:last-child').setAttribute('aria-current','page');
        main.className='page ${role === 'admin' ? 'ks-menu' : ''}';
        main.innerHTML='<h1>${title}</h1>${content}<button type="button" class="ks-row" onclick="bad++"><span class="ks-row-main"><span class="ks-row-title">Удалить</span></span></button>';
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


// Current coach shell (#911): fixed five tabs, profile and log in More,
// not in Group. This is a hand-authored iframe fixture, not real Telegram.
async function coachScenario(mode = '') {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const blocked = [];
  const labels = mode === 'old' ? ['Отметки','Матчи','Посещаемость','Группа','Касса']
    : mode === 'missing-tab' ? ['Отметки','Матчи','Группа','Еще']
    : ['Отметки','Матчи','Посещаемость','Группа','Еще'];
  const fixtureUrl = 'https://app.test/coach-fixture';
  try {
    const fixture = `<meta charset="utf-8"><main class="page"><h1>Отметки</h1></main>
      <button type="button" onclick="bad++">Мой профиль</button>
      <nav class="ks-bottomnav"><div>${labels.map((label, i) => '<button type="button" ' + (i === 0 ? 'aria-current="page" ' : '') + 'onclick="openTab(this,\'' + label + '\')"><span>' + label + '</span></button>').join('')}</div></nav>
      <script>
        let bad=0, steps=[];
        const main=document.querySelector('main');
        const row=(title,call)=>'<button type="button" class="ks-row" onclick="'+call+'"><span class="ks-row-main"><span class="ks-row-title">'+title+'</span><span class="ks-row-sub">private-coach-fixture</span></span></button>';
        const back=call=>'<button type="button" class="ks-back" onclick="'+call+'">Назад</button>';
        function hub(){main.className='page';main.innerHTML='<h1>Еще</h1>'+${mode === 'missing-profile' ? "''" : "row('Мой профиль','profile()')"}+${mode === 'missing-log' ? "''" : "row('Учет','log()')"}+${mode === 'earnings' ? "row('Мой заработок','earnings()')" : "''"}+'<button type="button" onclick="bad++">Дневник сборов · Synthetic</button>'+row('Удалить','bad++');}
        function openTab(button,label){document.querySelector('[aria-current]').removeAttribute('aria-current');button.setAttribute('aria-current','page');steps.push(label);main.className=label==='Группа'?'page ks-group-roster':'page';if(label==='Еще')hub();else main.innerHTML='<h1>'+(label==='Посещаемость'?'Статистика':label)+'</h1>'+(label==='Группа'?'<div>'+row('Состав и посещаемость','bad++')+'</div>':'');}
        function profile(){steps.push('profile');main.innerHTML=back('hub()')+'<h1>Мой профиль</h1>'+${mode === 'no-groups' ? "''" : "row('Мои группы','groups()')"}+${mode === 'duplicate-groups' ? "row('Мои группы','bad++')" : "''"};}
        function groups(){steps.push('groups');main.innerHTML=back('returnProfile()')+'<h1>${mode === 'wrong-groups' ? 'Создание' : 'Мои группы'}</h1><p class="muted">Дата проверки · 02.01.2027</p>';}
        function returnProfile(){profile();steps.pop();steps.push('back-groups');}
        function log(){steps.push('log');main.innerHTML=back('hub()')+'<h1>Учет</h1>';}
        function earnings(){steps.push('earnings');main.innerHTML=back('hub()')+'<h1>Мой заработок</h1>';}
      </script>`;
    await page.route('**/*', r => {
      if (r.request().url() === fixtureUrl && r.request().method() === 'GET') return r.fulfill({contentType:'text/html',body:fixture});
      blocked.push(r.request().method()); return r.abort('blockedbyclient');
    });
    await page.routeWebSocket('**/*', ws => { blocked.push('WebSocket'); ws.close(); });
    await page.setContent('<iframe></iframe><iframe style="border:none" width="390" height="500" src="'+fixtureUrl+'"></iframe>');
    const {report,dir} = await capture(page,{role:'coach',host:'app.test',output,timeout:500});
    assert.deepEqual(blocked,[]);
    assert.equal(await page.frames()[2].evaluate(()=>bad),0);
    const steps = await page.frames()[2].evaluate(()=>steps);
    for (const file of await fs.readdir(dir)) {
      const bytes = await fs.readFile(path.join(dir,file));
      if (file.endsWith('.png')) assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[390,500]);
      else assert.doesNotMatch(bytes.toString(), /private-coach-fixture|https:|Удалить|Дневник сборов/);
    }
    return {report,steps};
  } finally { await page.close(); }
}
for (const mode of ['', 'earnings', 'no-groups']) test('coach current navigation '+(mode||'default'),async()=>{
  const {report,steps}=await coachScenario(mode);
  assert.equal(report.status,'complete',JSON.stringify(report));
  assert.deepEqual(report.tabs,['Отметки','Матчи','Посещаемость','Группа','Еще']);
  assert.deepEqual(report.screens.map(s=>s.title),[...report.tabs,'Мой профиль',...(mode==='no-groups'?[]:['Мои группы']),'Учет',...(mode==='earnings'?['Мой заработок']:[])]);
  assert.deepEqual(steps,['Матчи','Посещаемость','Группа','Еще','profile',...(mode==='no-groups'?[]:['groups','back-groups']),'log',...(mode==='earnings'?['earnings']:[])]);
});
for(const [mode,reason] of Object.entries({old:'role-mismatch','missing-tab':'role-mismatch','missing-profile':'missing-menu','missing-log':'missing-menu','duplicate-groups':'ambiguous','wrong-groups':'unexpected-screen'}))test('coach fails closed '+mode,async()=>{
  const {report,steps}=await coachScenario(mode);
  assert.equal(report.status,'stopped');assert.equal(report.reason,reason);
  assert.equal(report.screens.some(s=>s.title==='Мои группы'),false);
  assert.equal(steps.includes('log'),false);
  if (mode==='old'||mode==='missing-tab') assert.deepEqual(steps,[]);
  if (mode==='missing-profile'||mode==='missing-log') {
    assert.deepEqual(steps,['Матчи','Посещаемость','Группа','Еще']);
    assert.deepEqual(report.screens.map(s=>s.title),report.tabs);
    assert.equal(report.step, mode==='missing-profile'?'Мой профиль':'Учет');
  }
});
