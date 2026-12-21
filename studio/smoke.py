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
    browser.close()
