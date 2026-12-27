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

 click('Запись');click('Записать: Alex Demo');assert p.get_by_role('button',name='Отменить запись: Alex Demo').count()==1
 click('Отменить запись: Alex Demo');assert p.get_by_role('button',name='Записать: Alex Demo').count()==1
 p.get_by_text('Экипировка',exact=True).last.click();p.wait_for_timeout(500);click('Заказать экипировку')
 p.get_by_label('Позиция 1',exact=True).select_option('Дождевик');p.wait_for_timeout(250);p.get_by_label('Размер 1',exact=True).select_option('M');click('Оформить заказ');assert 'Заказ оформлен' in p.locator('body').inner_text()
 p.get_by_text('Оплата',exact=True).last.click();p.wait_for_timeout(400);assert 'Дождевик' in p.locator('body').inner_text() and '85 ₾' in p.locator('body').inner_text()
 pick('owner');click('Источники полные: показывать итог');assert 'Чистое движение' in p.locator('body').inner_text()
 pick('guest');click('Попробовать запись');click('Сохранить демо-заявку');assert 'Ничего не отправлено.' in p.locator('body').inner_text()
 click('Сбросить демо');assert '3 из 6 тренировок' in p.locator('body').inner_text()
 p.get_by_text('Экипировка',exact=True).last.click();p.wait_for_timeout(300);assert 'Заказов пока нет' in p.locator('body').inner_text()
 print('REGRESSION_PASS',errs,net,logs[:10]);assert not errs and not net and not logs
 b.close()