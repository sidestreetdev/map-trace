import {
  type APIRequestContext,
  type Browser,
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { documentsUrl, EMULATOR_ADMIN, seedLocalAccess } from "../../apps/web/dev/local-access.ts";

export const FIRESTORE_URL = "http://127.0.0.1:8185";
export const AUTH_URL = "http://127.0.0.1:9199";
const DOCUMENTS_URL = documentsUrl(FIRESTORE_URL);

export enum Login {
  Admin = "local-admin",
  User = "local-user",
  Visitor = "local-visitor",
  Unverified = "local-unverified",
}

/** Each test starts with only the access list in the database, and fails if the app logs an unexpected error. */
export const test = base.extend<{ emulators: undefined; pageErrors: undefined }>({
  emulators: [
    async ({ request }, use) => {
      await request.delete(`${FIRESTORE_URL}/emulator${new URL(DOCUMENTS_URL).pathname}`);
      await request.delete(`${AUTH_URL}/emulator/v1/projects/demo-map-trace/accounts`, {
        headers: EMULATOR_ADMIN,
      });
      expect(await seedLocalAccess(FIRESTORE_URL)).toBe(true);
      await use(undefined);
    },
    { auto: true },
  ],
  pageErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on("weberror", (e) => errors.push(e.error().message));
      await use(undefined);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

export async function logIn(page: Page, login: Login): Promise<void> {
  await page.goto("/");
  await page.getByTestId(`login-${login}`).click();
}

export async function logInToList(page: Page, login: Login): Promise<void> {
  await logIn(page, login);
  await expect(page.getByTestId("new-trace")).toBeVisible();
  await expect(page.getByTestId("trace-list")).not.toContainText("Loading");
}

/** Draws and saves a line. The editor stays open. */
export async function createTrace(page: Page, name: string): Promise<void> {
  await page.getByTestId("new-trace").click();
  await page.getByTestId("trace-name").fill(name);
  const map = await page.locator("#map canvas").boundingBox();
  if (!map) throw new Error("map canvas not found");
  await page.mouse.click(map.x + 200, map.y + 200);
  await page.mouse.click(map.x + 500, map.y + 200);
  await page.keyboard.press("Enter");
  await save(page);
}

export async function save(page: Page): Promise<void> {
  await page.getByTestId("save").click();
  await expect(page.getByTestId("save")).toHaveText("Saved");
}

export const traceRow = (page: Page, name: string): Locator =>
  page.getByTestId("trace-item").filter({ hasText: name });

/** Every request to the emulators fails, as with no network. The page itself still loads. */
export async function disconnect(page: Page): Promise<void> {
  await page.route(/127\.0\.0\.1:(8185|9199)/, (route) => route.abort());
}

export async function reconnect(page: Page): Promise<void> {
  await page.unroute(/127\.0\.0\.1:(8185|9199)/);
}

/** The server denies the query for the traces, and permits all other requests. */
export async function denyTraceQuery(page: Page): Promise<void> {
  await page.route(/127\.0\.0\.1:8185.*:runQuery/, (route) => {
    if (!route.request().postData()?.includes('"traces"')) return route.continue();
    return route.fulfill({
      status: 403,
      headers: { "access-control-allow-origin": "*" },
      json: [{ error: { code: 403, status: "PERMISSION_DENIED", message: "Denied by the test." } }],
    });
  });
}

/** Changes one text field of the only trace in the database, without the rules. */
export async function patchOnlyTrace(
  request: APIRequestContext,
  field: string,
  value: string,
): Promise<void> {
  const list = await request.get(`${DOCUMENTS_URL}/traces`, { headers: EMULATOR_ADMIN });
  const { documents } = (await list.json()) as { documents: { name: string }[] };
  expect(documents).toHaveLength(1);
  const id = documents[0]?.name.split("/").at(-1);
  const response = await request.patch(`${DOCUMENTS_URL}/traces/${id}?updateMask.fieldPaths=${field}`, {
    headers: EMULATOR_ADMIN,
    data: { fields: { [field]: { stringValue: value } } },
  });
  expect(response.ok()).toBe(true);
}

export async function removeAccess(request: APIRequestContext, email: string): Promise<void> {
  const response = await request.delete(`${DOCUMENTS_URL}/access/${email}`, { headers: EMULATOR_ADMIN });
  expect(response.ok()).toBe(true);
}

/** The page of a different person, with its own login. The caller closes its context. */
export async function openSecondBrowser(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

/** Writes `count` old access requests without the rules. */
export async function seedAccessRequests(request: APIRequestContext, count: number): Promise<void> {
  const root = new URL(DOCUMENTS_URL).pathname.replace("/v1/", "");
  const response = await request.post(`${DOCUMENTS_URL}:commit`, {
    headers: EMULATOR_ADMIN,
    data: {
      writes: Array.from({ length: count }, (_, i) => ({
        update: {
          name: `${root}/accessRequests/person${1000 + i}@example.com`,
          fields: { createdAt: { timestampValue: "2025-01-01T12:00:00Z" } },
        },
      })),
    },
  });
  expect(response.ok()).toBe(true);
}
