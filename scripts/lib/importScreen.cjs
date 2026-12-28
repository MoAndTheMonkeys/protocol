const toggle = (page) => page.locator(".import-matched button");

async function openColumns(page) {
  await toggle(page).waitFor();
  if ((await toggle(page).getAttribute("aria-expanded")) !== "true") await toggle(page).click();
}

const showAllRows = (page) => page.locator(".import-filter button.all").click();

module.exports = { openColumns, showAllRows };
