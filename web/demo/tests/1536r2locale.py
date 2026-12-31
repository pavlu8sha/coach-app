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
 p.route('**/*',route)
 p.goto('http://demo.test/?lang=ka')
 p.get_by_label('Выберите роль',exact=True).wait_for()
 assert p.locator('html').get_attribute('lang')=='ru'
 assert p.get_by_text('Мероприятия',exact=True).count()==1
 assert p.get_by_role('button',name='Мероприятия',exact=False).count()==0
 assert p.get_by_text('Недоступно в демо',exact=True).count()>=2
 p.get_by_label('Сменить язык').click()
 p.get_by_label('Choose role',exact=True).wait_for()
 assert p.locator('html').get_attribute('lang')=='en'
 assert p.get_by_text('Club events',exact=True).count()==1
 assert p.get_by_role('button',name='Club events',exact=False).count()==0
 assert p.get_by_text('Unavailable in demo',exact=True).count()>=2
 p.goto('http://demo.test/?lang=ka')
 p.get_by_label('Choose role',exact=True).wait_for()
 assert p.locator('html').get_attribute('lang')=='en'
 p.evaluate("localStorage.setItem('ks.lang','ka')")
 p.goto('http://demo.test/')
 p.get_by_label('Выберите роль',exact=True).wait_for()
 assert p.locator('html').get_attribute('lang')=='ru'
 print('LOCALE_AND_EVENTS_PASS',errs,net,logs[:10]);assert not errs and not net and not logs
 b.close()
