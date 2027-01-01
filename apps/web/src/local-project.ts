// The Firebase project of an emulator build. A production build must not contain this file (see test/build.test.ts).

/** A project id with this start can never reach real data. */
const DEMO_PREFIX = "demo-";

export const LOCAL_PROJECT_ID = "demo-map-trace";

/** The global variable of the page that selects a different demo project. Each worker of the e2e tests sets its own. */
export const PROJECT_ID_VARIABLE = "__LOCAL_PROJECT_ID__";

export function readLocalProjectId(): string {
  const projectId = (globalThis as Record<string, unknown>)[PROJECT_ID_VARIABLE] ?? LOCAL_PROJECT_ID;
  if (typeof projectId !== "string" || !projectId.startsWith(DEMO_PREFIX)) {
    throw new Error(`${PROJECT_ID_VARIABLE} must start with "${DEMO_PREFIX}".`);
  }
  return projectId;
}
