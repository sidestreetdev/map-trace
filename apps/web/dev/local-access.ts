import { LOCAL_ACCOUNTS } from "../src/local-accounts.ts";

const PROJECT_ID = "demo-map-trace";
const DOCUMENTS = `projects/${PROJECT_ID}/databases/(default)/documents`;
const ALREADY_EXISTS = 409;

/** The emulator skips the security rules for this token. */
export const EMULATOR_ADMIN = { authorization: "Bearer owner" };

/** The REST address of the documents in the Firestore emulator at `emulatorUrl`. */
export const documentsUrl = (emulatorUrl: string) => `${emulatorUrl}/v1/${DOCUMENTS}`;

/**
 * Sets the `list` mode and gives the fake admin and the fake user access. All of it is one commit that needs an empty
 * place for each document, so saved data never changes. Returns false if a document was there.
 */
export async function seedLocalAccess(emulatorUrl: string): Promise<boolean> {
  const documents: [path: string, field: string, value: string][] = [
    ["config/access", "mode", "list"],
    ...LOCAL_ACCOUNTS.flatMap(({ email, role }): [string, string, string][] =>
      role ? [[`access/${email}`, "role", role]] : [],
    ),
  ];
  const response = await fetch(`${documentsUrl(emulatorUrl)}:commit`, {
    method: "POST",
    headers: { ...EMULATOR_ADMIN, "content-type": "application/json" },
    body: JSON.stringify({
      writes: documents.map(([path, field, value]) => ({
        update: { name: `${DOCUMENTS}/${path}`, fields: { [field]: { stringValue: value } } },
        currentDocument: { exists: false },
      })),
    }),
  });
  if (response.ok) return true;
  if (response.status === ALREADY_EXISTS) return false;
  throw new Error(`The seed failed: ${response.status} ${await response.text()}`);
}
