import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const SITE_FOLDER = "dist";
/** The value of VITE_FIREBASE_PROJECT_ID in ci.yml and docs/development.md. */
const FAKE_PROJECT_ID = "demo-map-trace";

function listSiteFiles(): string[] {
  return readdirSync(SITE_FOLDER, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`.slice(SITE_FOLDER.length));
}

test("each built file loads", async ({ request }) => {
  const files = listSiteFiles();
  expect(files).toContain("/index.html");
  for (const file of files) {
    const response = await request.get(encodeURI(file));
    expect(response.status(), file).toBe(200);
  }
});

test("each script and the map worker have a JavaScript type", async ({ request }) => {
  const scripts = listSiteFiles().filter((file) => /\.m?js$/.test(file));
  expect(scripts.some((file) => file.endsWith(".mjs"))).toBe(true);
  for (const script of scripts) {
    const response = await request.get(script);
    expect(response.headers()["content-type"], script).toContain("text/javascript");
  }
});

test("a script has the Firebase project id of the build", () => {
  const scripts = listSiteFiles().filter((file) => file.endsWith(".js"));
  const code = scripts.map((script) => readFileSync(`${SITE_FOLDER}${script}`, "utf8")).join("\n");
  expect(code.includes(FAKE_PROJECT_ID)).toBe(true);
});

test("the page opens with no failed request to its own server and no API request", async ({
  page,
  baseURL,
}) => {
  const failedPaths: string[] = [];
  const apiPaths: string[] = [];
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/")) apiPaths.push(pathname);
  });
  page.on("response", (response) => {
    const { origin, pathname } = new URL(response.url());
    if (origin === baseURL && !response.ok()) failedPaths.push(pathname);
  });

  await page.goto("/");
  await expect(page.getByTestId("login-screen")).toBeVisible();
  await page.waitForLoadState("networkidle");

  expect(failedPaths).toEqual([]);
  expect(apiPaths).toEqual([]);
});

test("the login screen has only the Google button and no fake account", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("login-screen").getByRole("button")).toHaveText(["Log in with Google"]);
});

test("the fonts load", async ({ page }) => {
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  await page.goto("/");
  const loadedFaces = await page.evaluate(async () => {
    const faces = await Promise.all([
      document.fonts.load('16px "Overpass"'),
      document.fonts.load('16px "Overpass Mono"'),
    ]);
    return faces.map((matches) => matches.length);
  });
  expect(loadedFaces).toEqual([1, 1]);
});

test("each icon in the page is an image", async ({ page, request }) => {
  await page.route(/arcgisonline\.com/, (route) => route.abort());
  await page.goto("/");
  const iconPaths = await page
    .locator('link[rel="icon"], link[rel="apple-touch-icon"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  expect(iconPaths.length).toBeGreaterThan(0);
  for (const iconPath of iconPaths) {
    const response = await request.get(iconPath);
    expect(response.status(), iconPath).toBe(200);
    expect(response.headers()["content-type"], iconPath).toContain("image/");
  }
});

// This proves that the test server does not hide a missing file.
test("an unknown path gives 404", async ({ request }) => {
  const response = await request.get("/no-such-file.js");
  expect(response.status()).toBe(404);
});
