import {
  type APIRequestContext,
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  documentsRoot,
  documentsUrl,
  EMULATOR_ADMIN,
  seedLocalAccess,
} from "../apps/web/dev/local-access.ts";
import { LOCAL_PROJECT_ID, PROJECT_ID_VARIABLE } from "../apps/web/src/local-project.ts";
import { expectRulesApply } from "./rules-check.ts";

export const FIRESTORE_URL = "http://127.0.0.1:8185";

export enum Login {
  Admin = "local-admin",
  User = "local-user",
  Visitor = "local-visitor",
  Unverified = "local-unverified",
}

/** Errors that a test causes on purpose: blocked map tiles, and requests that the server denies or that do not arrive. */
const EXPECTED_CONSOLE_ERROR = /arcgisonline|Failed to load resource|@firebase/;

/** Direct access to the Firestore data of the worker, without the app and without the rules. */
interface ProjectStore {
  request: APIRequestContext;
  projectId: string;
  url: string;
}

interface TestFixtures {
  store: ProjectStore;
  emulators: undefined;
  pageErrors: undefined;
  /** Connects the pages of a browser context to the project of the worker. */
  connectToProject: (context: BrowserContext) => Promise<void>;
  /** Opens the page of a different person, with its own login. The caller closes its context. */
  openSecondBrowser: () => Promise<Page>;
}

interface WorkerFixtures {
  projectId: string;
}

const storeUrl = (projectId: string) => documentsUrl({ emulatorUrl: FIRESTORE_URL, projectId });

async function resetProject(projectId: string): Promise<void> {
  const response = await fetch(storeUrl(projectId).replace("/v1/", "/emulator/v1/"), { method: "DELETE" });
  expect(response.ok).toBe(true);
  expect(await seedLocalAccess({ emulatorUrl: FIRESTORE_URL, projectId })).toBe(true);
}

/**
 * Each worker has its own Firestore project, so tests can run at the same time. Each test starts with only the access
 * list in that project, and fails if the app logs an unexpected error or uses a different project.
 *
 * All workers share the login accounts, because the login emulator ignores the project of a browser request. The
 * accounts never change, so no test deletes them: a deletion ends the logins of the other workers.
 */
export const test = base.extend<TestFixtures, WorkerFixtures>({
  projectId: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright needs an object pattern here.
    async ({}, use, { parallelIndex }) => {
      const projectId = `${LOCAL_PROJECT_ID}-${parallelIndex}`;
      await resetProject(projectId);
      await expectRulesApply(storeUrl(projectId));
      await use(projectId);
    },
    { scope: "worker" },
  ],
  store: async ({ request, projectId }, use) => {
    await use({ request, projectId, url: storeUrl(projectId) });
  },
  emulators: [
    async ({ projectId }, use) => {
      await resetProject(projectId);
      await use(undefined);
    },
    { auto: true },
  ],
  connectToProject: async ({ projectId }, use) => {
    const foreignRequests: string[] = [];
    await use(async (context) => {
      await context.addInitScript(([name, value]) => Object.assign(globalThis, { [name]: value }), [
        PROJECT_ID_VARIABLE,
        projectId,
      ] as const);
      context.on("request", (r) => {
        const isForeign =
          r.url().startsWith(FIRESTORE_URL) &&
          !r.url().startsWith(`${FIRESTORE_URL}/v1/projects/${projectId}/`);
        if (isForeign) foreignRequests.push(r.url());
      });
    });
    expect(foreignRequests, "requests to the Firestore project of a different worker").toEqual([]);
  },
  context: async ({ context, connectToProject }, use) => {
    await connectToProject(context);
    await use(context);
  },
  openSecondBrowser: async ({ browser, connectToProject }, use) => {
    await use(async () => {
      const context = await browser.newContext();
      await connectToProject(context);
      return context.newPage();
    });
  },
  pageErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on("weberror", (e) => errors.push(e.error().message));
      // A broken MapLibre worker, for example, draws no lines but logs an error here.
      context.on("console", (m) => {
        if (m.type() === "error" && !EXPECTED_CONSOLE_ERROR.test(m.text())) errors.push(m.text());
      });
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

// The tests need no satellite tiles: they click by pixel on the map canvas, and read the numbers in the side panel.
//
// The app opens at zoom 16 near 42.03°N. MapLibre uses 512 px tiles, so one pixel is
// 40075016.686 · cos(42.03°) / (512 · 2^16) ≈ 0.8875 m.

export async function getMapBox(page: Page) {
  const box = await page.locator("#map canvas").boundingBox();
  if (!box) throw new Error("map canvas not found");
  return box;
}

export async function clickMap(page: Page, x: number, y: number): Promise<void> {
  const map = await getMapBox(page);
  await page.mouse.click(map.x + x, map.y + y);
}

export async function openNewTrace(page: Page, name: string): Promise<void> {
  await page.getByTestId("new-trace").click();
  await page.getByTestId("trace-name").fill(name);
}

/** Draws a closed ring with sides of 200 px, about 177.5 m. */
export async function drawSquare(page: Page): Promise<void> {
  await clickMap(page, 300, 250);
  await clickMap(page, 500, 250);
  await clickMap(page, 500, 450);
  await clickMap(page, 300, 450);
  await page.locator('[data-testid=vertex][data-path="0"][data-index="0"]').click();
}

/** Draws a square and a divider from the middle of its top edge to the bottom edge. */
export async function drawDividedSquare(page: Page, name: string): Promise<void> {
  await openNewTrace(page, name);
  await drawSquare(page);
  await page.getByTestId("add-divider").click();
  // A few pixels off the edges: the ends snap onto the ring.
  await clickMap(page, 400, 254);
  await clickMap(page, 400, 446);
}

/** Draws and saves a line. The editor stays open. */
export async function createTrace(page: Page, name: string): Promise<void> {
  await openNewTrace(page, name);
  await clickMap(page, 200, 200);
  await clickMap(page, 500, 200);
  await page.keyboard.press("Enter");
  await save(page);
}

export async function save(page: Page): Promise<void> {
  await page.getByTestId("save").click();
  await expect(page.getByTestId("save")).toHaveText("Saved");
}

export const traceRow = (page: Page, name: string): Locator =>
  page.getByTestId("trace-item").filter({ hasText: name });

export const traceRowById = (page: Page, id: string): Locator =>
  page.locator(`[data-testid=trace-list] li[data-id="${id}"]`);

export const listedTraceIds = (page: Page): Promise<string[]> =>
  page
    .locator("[data-testid=trace-list] li[data-id]")
    .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.id as string));

/** A valid document id that is easy to read in a failure. */
export const testId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

interface BackupTrace {
  id: string;
  name: string;
  color: string;
  groupId: string | null;
  paths: number[][][];
}

/** A trace in the form of a version 1 backup file. The app calculates the lengths and areas again. */
export const backupTrace = (trace: Pick<BackupTrace, "id" | "name"> & Partial<BackupTrace>) => ({
  color: "#123456",
  groupId: null,
  createdAt: "2024-05-01T12:00:00.000Z",
  updatedAt: "2024-05-02T12:00:00.000Z",
  distanceM: 1,
  areaAcres: null,
  paths: [
    [
      [-93.64, 42.03],
      [-93.63, 42.03],
    ],
  ],
  dividers: [],
  sections: [],
  ...trace,
});

export const backupGroup = (id: string, name: string) => ({
  id,
  name,
  createdAt: "2024-05-01T12:00:00.000Z",
});

/** Version 1, so that the tests also show that the app still reads old files. */
export const backupFile = ({
  traces,
  groups = [],
}: {
  traces: ReturnType<typeof backupTrace>[];
  groups?: ReturnType<typeof backupGroup>[];
}) => ({
  format: "map-trace-backup",
  formatVersion: 1,
  exportedAt: "2025-01-01T00:00:00.000Z",
  groups,
  traces,
});

export const chooseBackupFile = (page: Page, backup: object): Promise<void> =>
  page.getByTestId("backup-file").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });

/** Gives the account known traces and groups, through the import of the app. The first trace is at the top. */
export async function importTraces(page: Page, content: Parameters<typeof backupFile>[0]): Promise<void> {
  await chooseBackupFile(page, backupFile(content));
  await page.getByTestId("backup-import-yes").click();
  await expect(page.getByTestId("backup-status")).toContainText("Added");
}

/** Resolves after the server accepted `count` writes. Call it before the action that saves. */
export async function waitForWrites(page: Page, count = 1): Promise<void> {
  let acceptedCount = 0;
  await page.waitForResponse(
    (r) =>
      r.url().includes("documents:commit") &&
      r.request().method() === "POST" &&
      r.ok() &&
      ++acceptedCount === count,
  );
}

/** The line color of each trace that MapLibre draws for the selection, by trace id. */
export const drawnSelection = (page: Page): Promise<Record<string, string>> =>
  page.evaluate(() => {
    const map = (window as unknown as { __mapTrace: import("maplibre-gl").Map }).__mapTrace;
    const features = map.queryRenderedFeatures({ layers: ["selection-lines"] });
    return Object.fromEntries(features.map((f) => [f.properties.id, f.properties.color]));
  });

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
export async function patchOnlyTrace(store: ProjectStore, field: string, value: string): Promise<void> {
  const list = await store.request.get(`${store.url}/traces`, { headers: EMULATOR_ADMIN });
  const { documents } = (await list.json()) as { documents: { name: string }[] };
  expect(documents).toHaveLength(1);
  const id = documents[0]?.name.split("/").at(-1);
  const response = await store.request.patch(`${store.url}/traces/${id}?updateMask.fieldPaths=${field}`, {
    headers: EMULATOR_ADMIN,
    data: { fields: { [field]: { stringValue: value } } },
  });
  expect(response.ok()).toBe(true);
}

/** Deletes a trace without the app, as a different device does. */
export async function deleteStoredTrace(store: ProjectStore, id: string): Promise<void> {
  const response = await store.request.delete(`${store.url}/traces/${id}`, { headers: EMULATOR_ADMIN });
  expect(response.ok()).toBe(true);
}

export async function removeAccess(store: ProjectStore, email: string): Promise<void> {
  const response = await store.request.delete(`${store.url}/access/${email}`, { headers: EMULATOR_ADMIN });
  expect(response.ok()).toBe(true);
}

/** Writes `count` old access requests without the rules. */
export async function seedAccessRequests(store: ProjectStore, count: number): Promise<void> {
  const response = await store.request.post(`${store.url}:commit`, {
    headers: EMULATOR_ADMIN,
    data: {
      writes: Array.from({ length: count }, (_, i) => ({
        update: {
          name: `${documentsRoot(store.projectId)}/accessRequests/person${1000 + i}@example.com`,
          fields: { createdAt: { timestampValue: "2025-01-01T12:00:00Z" } },
        },
      })),
    },
  });
  expect(response.ok()).toBe(true);
}
