"""Smoke test for the offline camp diary mockup."""

import os
from pathlib import Path
from playwright.sync_api import sync_playwright


def check(browser, width):
    page = browser.new_page(viewport={"width": width, "height": 850})
    errors, requests = [], []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("request", lambda request: requests.append(request.url))
    page.set_content(Path(__file__).with_name("demo.html").read_text(encoding="utf-8"))

    def click(text):
        page.get_by_text(text, exact=True).first.click()

    def change(role):
        page.select_option("#role", index=role)

    def family():
        change(4)
        return page.locator("#view").inner_text()

    for role, pages in enumerate([3, 3, 4, 4, 1]):
        change(role)
        for index in range(pages):
            if role != 4:
                page.locator("nav button").nth(index).click()
            assert page.evaluate("document.documentElement.scrollWidth") <= width

    assert "предварительные" in family()
    change(3)
    click("Итоги")
    click("Утвердить весь дневник")
    click("Подтвердить")
    before = family()
    assert "Версия 1" in before
    assert all(text not in before for text in ["Ника А.", "Место", "Комната 103", "История изменений"])

    change(3)
    click("Итоги")
    click("Начать корректировку")
    click("Подтвердить")
    assert page.locator("dialog").is_visible()
    page.locator("dialog input").fill("Исправление примера")
    click("Подтвердить")
    click("Дневник")
    page.locator(".numbers").first.locator("button").first.click()
    assert before == family()
    change(3)
    click("Итоги")
    click("Утвердить новую версию")
    click("Подтвердить")
    after = family()
    assert "Версия 2" in after
    assert before.replace("Версия 1", "Версия 2") != after
    assert not errors and not requests, (errors, requests)
    page.close()
    print(width, "ok")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
        for width in (320, 390, 820):
            check(browser, width)
        browser.close()
