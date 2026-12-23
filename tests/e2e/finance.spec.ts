import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";

let profileDirectory: string;
let app: ElectronApplication | undefined;
let page: Page;
let origin: string;

async function dismissTour() {
  const skip = page.getByRole("button", { name: /^(Skip|Pular)$/ });
  const appeared = await skip.waitFor({ state: "visible", timeout: 2_000 }).then(() => true, () => false);
  if (appeared) await skip.click();
}

async function openScreen(path: string, heading: string | RegExp) {
  await page.goto(new URL(path, origin).href);
  await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  await dismissTour();
}

function launch() {
  return electron.launch({
    args: [".", `--user-data-dir=${profileDirectory}`],
    timeout: 30_000,
  });
}

async function useProfileWindow(window: Page) {
  page = window;
  await page.waitForURL(/http:\/\/127\.0\.0\.1:/);
  origin = new URL(page.url()).origin;
  // Finance and settings operations must work through the desktop's local server.
  await page.route(/^https?:\/\//, (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.setViewportSize({ width: 1400, height: 900 });
}

test.beforeAll(async () => {
  profileDirectory = await mkdtemp(join(tmpdir(), "granary-e2e-"));
  app = await launch();
  const picker = await app.firstWindow();
  await picker.locator("#name").fill("Finance verification");
  await picker.locator("#mode").selectOption("demo");
  const window = app.waitForEvent("window");
  await picker.locator("#create button[type=submit], #create button.primary").click();
  await useProfileWindow(await window);
  await openScreen("/configuracoes", /^(Settings|Configurações)$/);
  const pickerLanguage = page.getByRole("combobox", { name: /^(Language|Idioma)$/ });
  await pickerLanguage.click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
  if (profileDirectory) await rm(profileDirectory, { recursive: true, force: true });
});

test("settings language survives a reload", async () => {
  await openScreen("/configuracoes", "Settings");
  await page.getByRole("combobox", { name: "Language" }).click();
  await page.getByRole("option", { name: /Português/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Configurações" })).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  await expect(page.getByRole("heading", { level: 1, name: "Configurações" })).toBeVisible();
  await page.getByRole("combobox", { name: "Idioma" }).click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
});

test("settings shows the running app version and explains when app updates are unavailable", async () => {
  await openScreen("/configuracoes", "Settings");
  const version = await app!.evaluate(({ app }) => app.getVersion());
  expect(version).toMatch(/^\d+\.\d+\.\d+/);
  await expect(page.getByText(`Version ${version}`, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Check for updates" })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "App updates are unavailable in this build." })).toBeVisible();
});

test("transaction filters combine, and the Transfer picker hides the app-only bill category", async () => {
  await openScreen("/transactions", "Transactions");
  const types = page.getByRole("group", { name: "Type" });
  await types.getByRole("button", { name: /^Income/ }).click();
  await expect(types.getByRole("button", { name: /^Income/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Salário demo", { exact: true })).toBeVisible();
  await expect(page.getByText("Mercado da semana", { exact: true })).toHaveCount(0);

  await page.getByRole("group", { name: "Card", exact: true }).getByRole("button", { name: "Cartão Demo" }).click();
  await expect(page).toHaveURL(/[?&]card=CC(?:&|$)/);
  await expect(page).toHaveURL(/[?&]type=income(?:&|$)/);
  await expect(page.getByText("Ingresso de cinema", { exact: true })).toHaveCount(0);
  await types.getByRole("button", { name: /^Expenses/ }).click();
  await expect(page.getByText("Ingresso de cinema", { exact: true })).toBeVisible();
  await expect(page.locator(".bill-banner")).toBeVisible();

  await page.getByRole("button", { name: "New transaction" }).click();
  const form = page.getByRole("dialog", { name: "New transaction" });
  const method = form.getByRole("combobox", { name: "Payment method" });
  await method.click();
  await expect(page.getByRole("option", { name: /^IV —/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /^TR —/ })).toHaveCount(0);
  await method.press("Escape");
  await form.getByRole("button", { name: "Transfer", exact: true }).click();
  await expect(method).toHaveValue(/^TR —/);
  await method.click();
  await expect(page.getByRole("option", { name: /^DB —/ })).toHaveCount(0);
  await page.getByRole("option", { name: /^SQ —/ }).click();
  const category = form.getByRole("combobox", { name: "Category" });
  await category.click();
  await expect(page.getByRole("option", { name: /Saque/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Pagamento de fatura/ })).toHaveCount(0);
});

test("the transaction grid saves with Tab and focuses the paperclip", async () => {
  await openScreen("/transactions", "Transactions");
  const row = page.getByRole("row", { name: /Mercado da semana/ });
  const amount = row.locator("button[data-cell$=':amount']");
  await amount.press("F2");
  const editor = row.getByRole("textbox", { name: /^Amount/ });
  await editor.fill("20.00");
  await editor.press("Tab");
  await expect(amount).toContainText("20.00");
  const attachment = row.locator(".transactions__actions [data-cell]").first();
  await expect(attachment).toHaveAttribute("data-cell", /:attach$/);
  await expect(attachment).toBeFocused();
});

test("budget navigates by year and phone month, and saves a repeated amount", async () => {
  await openScreen("/budget?month=jan", "Budget");
  await page.getByRole("button", { name: "Next year" }).click();
  const previous = page.getByRole("button", { name: "Previous year" });
  await expect(page.getByRole("button", { name: "Next year" })).toBeDisabled();
  await expect(page).toHaveURL(/[?&]month=jan(?:&|$)/);
  await previous.click();
  await expect(page.getByRole("button", { name: "Next year" })).toBeEnabled();

  const october = page.locator(".year-line button.year-cell[data-cell$=':9']").first();
  const key = await october.getAttribute("data-cell");
  await october.dblclick();
  const editor = page.locator(".year-cell__input");
  await editor.fill("12.34");
  await editor.press("Enter");
  const offer = page.locator(".year-offer");
  await expect(offer).toBeVisible();
  await offer.getByRole("button", { name: /repeat/i }).click();
  await expect(page.locator(`button[data-cell="${key?.split(":")[0]}:11"]`)).toContainText("12.34");
  await page.reload();
  await expect(page.locator(`button[data-cell="${key?.split(":")[0]}:11"]`)).toContainText("12.34");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  try {
    const months = page.locator(".month-chips").getByRole("button");
    await expect(months).toHaveCount(12);
    await months.nth(1).click();
    await expect(page).toHaveURL(/[?&]month=fev(?:&|$)/);
    await expect(months.nth(1)).toHaveAttribute("aria-pressed", "true");
  } finally {
    await page.emulateMedia({ colorScheme: null });
    await page.setViewportSize({ width: 1400, height: 900 });
  }
});

test("a category's paid-once switch persists in the local profile", async () => {
  const path = "/cadastros?tab=categorias";
  await openScreen(path, "Setup");
  const editRent = async () => {
    await page.getByRole("button", { name: /Actions for Aluguel/ }).click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    return page.getByRole("dialog", { name: "Edit category" });
  };
  const dialog = await editRent();
  const paidOnce = dialog.getByRole("switch", { name: "Paid once a month" });
  await expect(paidOnce).not.toBeChecked();
  await paidOnce.click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await openScreen(path, "Setup");
  const saved = await editRent();
  await expect(saved.getByRole("switch", { name: "Paid once a month" })).toBeChecked();
  await openScreen("/analise", "Analysis");
  await expect(page.locator(".month-detail").getByRole("row", { name: /Aluguel/ })
    .getByRole("cell", { name: "Paid", exact: true })).toBeVisible();
});

test("normal quit and relaunch reopen the same local ledger offline", async () => {
  await openScreen("/transactions", "Transactions");
  const row = () => page.getByRole("row", { name: /Mercado da semana/ });
  const amount = () => row().locator("button[data-cell$=':amount']");
  await amount().press("F2");
  const editor = row().getByRole("textbox", { name: /^Amount/ });
  await editor.fill("37.25");
  await editor.press("Enter");
  await expect(amount()).toContainText("37.25");

  await app!.close();
  app = await launch();
  await useProfileWindow(await app.firstWindow());
  await openScreen("/transactions", "Transactions");
  await expect(amount()).toContainText("37.25");
  await openScreen("/configuracoes", "Settings");
  await expect(page.getByRole("main").getByText("Finance verification", { exact: true })).toBeVisible();
});

test("the update button reports a check, a download, and a staged update", async () => {
  // Use native updater responses without downloading a release into the test app.
  await app!.evaluate(({ app, ipcMain }) => {
    ipcMain.removeHandler("updates:info");
    ipcMain.removeHandler("updates:check");
    ipcMain.handle("updates:info", () => ({ version: app.getVersion(), status: "idle" }));
    ipcMain.handle("updates:check", (event) => {
      event.sender.send("updates:status", "checking");
      return { ok: true };
    });
  });
  await openScreen("/configuracoes", "Settings");
  const check = page.getByRole("button", { name: "Check for updates" });
  await check.click();
  await expect(page.getByText("Checking for updates…", { exact: true })).toBeVisible();

  await app!.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send("updates:status", "downloading");
  });
  await expect(page.getByText("Downloading the update…", { exact: true })).toBeVisible();
  await expect(check).toBeDisabled();

  await app!.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send("updates:status", "ready");
  });
  await expect(page.getByText("Update ready. Quit and reopen Granary to install it.", { exact: true })).toBeVisible();
  await expect(check).toBeDisabled();
});
