"""Run after build with localhost:4173 serving dist and Python Playwright installed."""
import shutil
from playwright.sync_api import sync_playwright


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.goto("http://127.0.0.1:4173")

    def click(action):
        page.click(f'[data-a="{action}"]')

    assert page.locator(".card").count() == 9
    page.select_option("#duration", "10")
    page.select_option("#level", "1")
    assert page.locator(".card").count() == 3
    click("demo")
    click("save")
    page.reload()
    click("tab:1")
    click("copy:0")
    page.fill("[data-k=players]", "9")
    assert "Без роли" in page.inner_text("aside")
    page.fill('[data-min="0"]', "9")
    click("down:0")
    click("save")
    assert page.locator("article").count() == 2
    click("open:0")
    assert page.input_value("[data-k=players]") == "12"
    page.evaluate("window.print=()=>{}")
    click("print")
    assert page.locator("#paper article").count() == 6
    click("tab:0")
    for width in [780, 390, 320]:
        page.set_viewport_size({"width": width, "height": 820})
        for lang in ["ru", "en"]:
            assert page.get_attribute("html", "lang") == lang
            assert page.evaluate("document.body.scrollWidth") <= width
            click("view:triangle")
            page.keyboard.press("Escape")
            page.click("#lang")

    click("new")
    click("view:triangle")
    page.click("dialog .primary")
    assert page.locator(".block").count() == 1
    page.fill("#search", "zzzzz")
    click("reset")
    click("tab:2")
    click("view:duel")
    click("close")
    page.evaluate("localStorage.setItem('touchline.plans.v1','broken')")
    page.reload()
    click("tab:1")
    click("retry")
    assert page.inner_text("#notice")
    click("demo")
    click("save")
    assert page.evaluate("localStorage.getItem('touchline.plans.v1')") == "broken"
    assert not errors, errors
    page.evaluate("localStorage.clear()")
    page.reload()
    page.set_default_timeout(3000)
    page.set_viewport_size({"width": 1360, "height": 875})
    click("create")
    page.fill("#draw [name=name]", "Выход через фланг")
    page.fill("#draw [name=rules]", "Передайте мяч на фланг и откройтесь за спиной защитника.")
    page.fill("#draw [name=goal]", "Освободить коридор для рывка")
    def mark(tool, points):
        click("tool:" + tool)
        field = page.locator("#field")
        box = field.bounding_box()
        for x, y in points:
            field.click(position={"x": x * box["width"]/300, "y": y * box["height"]/150})
    mark("team", [(55, 100), (150, 34), (210, 112)])
    mark("opponents", [(120, 76), (200, 65)])
    mark("markers", [(244, 18), (244, 53)])
    mark("ball", [(66, 99)])
    mark("nets", [(278, 74)])
    mark("pass", [(70, 91), (137, 42)])
    mark("run", [(71, 106), (151, 118)])
    mark("erase", [(55, 100)])
    click("undo")
    click("tool:move")
    click("useDrill")
    assert page.locator(".block").count() == 1
    page.fill("[data-k=title]", "Пятничная тренировка")
    click("custom")
    click("save")
    click("record")
    page.locator("[name=actual]").last.fill("0")
    page.locator("[name=actual]").first.fill("13")
    page.fill("[name=team]", "Юниоры")
    page.click("#logForm button")
    assert page.locator(".entry details").count() == 1
    page.reload()
    click("tab:3")
    assert "13 мин" in page.inner_text(".entry")
    click("repeat:0")
    page.evaluate("window.print=()=>{}")
    click("print")
    assert page.locator("#paper .pitch circle").count() == 9
    click("tab:0")
    page.set_viewport_size({"width": 390, "height": 840})
    page.locator(".view").first.click()
    page.locator("dialog [data-a^='variant:']").click()
    assert page.evaluate("document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth")
    page.fill("#draw [name=name]", "<b>Test</b>")
    click("saveDrill")
    assert page.locator(".card").count() == 2
    assert "<b>Test</b>" in page.inner_text(".grid")
    click("tab:3")
    assert "Test" not in page.inner_text(".entry")
    assert not errors, errors
    click("redraw:0")
    page.fill("#draw [name=name]", "Другая версия")
    click("useDrill")
    assert "Другая версия" in page.inner_text(".block")
    assert "Другая версия" not in page.inner_text(".entry")
    page.click("#lang")
    click("redraw:0")
    assert "Replace in plan" in page.inner_text("dialog")
    page.keyboard.press("Escape")
    assert not errors, errors
    browser.close()
