import { expect } from "@playwright/test";
import { LOCAL_ACCOUNTS } from "../apps/web/src/local-accounts.ts";

const AUTH_URL = "http://127.0.0.1:9199";
const OK = 200;
const DENIED = 403;

/** Logs in with the request that the app sends. */
async function fetchLoginToken(googleId: string): Promise<string> {
  const account = LOCAL_ACCOUNTS.find((a) => a.googleId === googleId);
  if (!account) throw new Error(`No fake account ${googleId}`);
  const googleToken = JSON.stringify({
    sub: googleId,
    email: account.email,
    email_verified: account.isVerified,
  });
  const response = await fetch(
    `${AUTH_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestUri: "http://localhost",
        returnSecureToken: true,
        postBody: new URLSearchParams({ providerId: "google.com", id_token: googleToken }).toString(),
      }),
    },
  );
  expect(response.status).toBe(OK);
  return ((await response.json()) as { idToken: string }).idToken;
}

/**
 * Makes sure that the real rules guard the documents at `documentsUrl`, which must have the access list. Without this
 * check, each test can pass in a project that has no rules.
 */
export async function expectRulesApply(documentsUrl: string): Promise<void> {
  const authorization = `Bearer ${await fetchLoginToken("local-user")}`;
  const fetchStatus = async (path: string, init?: RequestInit) =>
    (await fetch(`${documentsUrl}/${path}`, init)).status;

  const statuses = {
    ownAccess: await fetchStatus("access/user@example.com", { headers: { authorization } }),
    ownAccessWithoutLogin: await fetchStatus("access/user@example.com"),
    accessOfOtherPerson: await fetchStatus("access/admin@example.com", { headers: { authorization } }),
    writeOfOwnAccess: await fetchStatus("access/user@example.com", {
      method: "PATCH",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify({ fields: { role: { stringValue: "admin" } } }),
    }),
  };

  expect(statuses, `the rules at ${documentsUrl}`).toEqual({
    ownAccess: OK,
    ownAccessWithoutLogin: DENIED,
    accessOfOtherPerson: DENIED,
    writeOfOwnAccess: DENIED,
  });
}
