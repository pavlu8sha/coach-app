from pathlib import Path
from playwright.sync_api import sync_playwright
import mimetypes, os
root=(Path(__file__).resolve().parents[2]/'dist-demo')
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('DEMO_CHROMIUM'),headless=True,args=['--no-sandbox'])
 p=b.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True);errs=[];net=[];logs=[]
 p.on('pageerror',lambda e:errs.append(str(e)));p.on('console',lambda m:logs.append((m.type,m.text)) if m.type=='error' else None)
 def route(r):
  from urllib.parse import urlparse
  u=urlparse(r.request.url)
  if u.hostname!='demo.test':net.append(r.request.url);r.abort();return
  path=root / (u.path.lstrip('/') or 'index.html')
  if path.is_file():r.fulfill(path=str(path),content_type=mimetypes.guess_type(path)[0] or 'application/octet-stream')
  else:net.append(r.request.url);r.abort()
 p.route('**/*',route);p.goto('http://demo.test/?lang=ru');p.wait_for_timeout(1500)

 def show(n): print(n, p.locator('body').inner_text().replace('\n',' | ')[0:1600])
 def pick(role): p.get_by_label('Выберите роль', exact=True).select_option(role);p.wait_for_timeout(600)
 def click(x): p.get_by_role('button',name=x,exact=True).first.click(timeout=5000);p.wait_for_timeout(600)

 # Check controls and real screens in RU.
 assert p.get_by_role('button',name='+ Добавить еще одного ребенка · Недоступно в демо').is_disabled()
 p.get_by_text('Оплата',exact=True).last.click();p.wait_for_timeout(400)
 assert 'Здесь нет реквизитов' in p.locator('body').inner_text()
 assert p.get_by_text('Повторить загрузку реквизитов').count()==0
 pick('admin')
 assert p.get_by_role('button',name='+ Добавить · Недоступно в демо').is_disabled()
 assert p.get_by_role('button',name='Загрузить из таблицы · Недоступно в демо').is_disabled()
 p.get_by_text('Оплаты',exact=True).last.click();p.wait_for_timeout(500)
 p.get_by_text('U10-A',exact=True).first.click();p.wait_for_timeout(300);show('ADMIN PAYMENT')
 assert p.get_by_role('button',name='Внести платеж · Недоступно в демо').first.is_disabled()
 assert p.get_by_role('button',name='Закрыть без оплаты · Недоступно в демо').first.is_disabled()
 pick('coach')
 assert 'Изменить время на этот день · Недоступно в демо' in p.locator('body').inner_text()
 assert 'Попробуйте групповые отметки выше' in p.locator('body').inner_text()
 assert p.get_by_role('button',name='Другая группа (доп. или перенос)… · Недоступно в демо').is_disabled()
 click('Все были');click('Сохранить отметки');assert p.get_by_role('button',name='Сохранить отметки',exact=True).is_disabled()
 pick('child');p.get_by_text('Профиль ›',exact=True).click();p.wait_for_timeout(400);p.get_by_text('Баллы',exact=True).first.click();p.wait_for_timeout(400)
 assert 'Всего накоплено: 4 балла' in p.locator('body').inner_text()
 pick('coach');p.get_by_role('button',name='Не был',exact=True).first.click();click('Сохранить отметки')
 pick('child');p.get_by_text('Профиль ›',exact=True).click();p.wait_for_timeout(400);p.get_by_text('Баллы',exact=True).first.click();p.wait_for_timeout(400);show('ABSENT')
 assert 'Всего накоплено: 3 балла' in p.locator('body').inner_text()
 pick('owner');p.get_by_label('Сменить язык').click();p.wait_for_timeout(600);show('OWNER EN')
 assert 'December 2026' in p.locator('body').inner_text() and 'Rent' in p.locator('body').inner_text() and 'Декабрь' not in p.locator('body').inner_text()
 p.get_by_label('Choose role',exact=True).select_option('admin');p.wait_for_timeout(400)
 assert p.get_by_role('button',name='Unavailable in demo',exact=False).count()>=2
 print('SCENARIO ERRORS',errs,net,logs[:10])
 for lg,rolelabel,theme in [('ru','Выберите роль','Сменить тему'),('en','Choose role','Toggle theme')]:
  p.goto('http://demo.test/?lang='+lg);p.wait_for_timeout(400)
  for width in [320,1280]:
   p.set_viewport_size({'width':width,'height':900})
   for _ in range(2):
    p.get_by_label(theme).click()
    for role in ['parent','child','coach','admin','owner','guest']:
     p.get_by_label(rolelabel,exact=True).select_option(role);p.wait_for_timeout(150)
     assert not p.evaluate('document.documentElement.scrollWidth>innerWidth'), (lg,width,role)
     print('MATRIX',lg,width,p.locator('html').get_attribute('data-theme'),role)
 print('ERRORS',errs,net,logs[:10]);assert not errs and not net and not logs
 b.close()