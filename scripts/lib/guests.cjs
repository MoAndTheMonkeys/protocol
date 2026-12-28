const guestRow = (page, name) => page.locator("li.guest").filter({ has: page.locator(".name", { hasText: name }) });
const guestCard = (page) => page.locator(".gcard");

async function openGuest(page, name) {
  const row = name ? guestRow(page, name) : page.locator("li.guest");
  await row.first().locator("button.row").click();
  await guestCard(page).waitFor();
  return guestCard(page);
}

async function closeGuest(page) {
  await page.locator(".gcard-x").click();
  await guestCard(page).waitFor({ state: "detached" });
}

const listMenu = (page) => page.locator(".guests .more > button");

async function menuNames(page) {
  await listMenu(page).click();
  const names = (await page.locator(".guests .more [role=menuitem]").allInnerTexts()).map((s) => s.trim());
  await page.keyboard.press("Escape");
  return names;
}

async function pickFromMenu(page, name) {
  await listMenu(page).click();
  await page.locator(".guests .more").getByRole("menuitem", { name, exact: true }).click();
}

async function openFilters(page) {
  await page.locator(".filterbtn").click();
  const sheet = page.locator(".sheet:has(.filtersheet)");
  await sheet.waitFor();
  return sheet;
}

async function closeFilters(page) {
  await page.keyboard.press("Escape");
  await page.locator(".filtersheet").waitFor({ state: "detached" });
}

module.exports = { guestRow, guestCard, openGuest, closeGuest, menuNames, pickFromMenu, openFilters, closeFilters };
