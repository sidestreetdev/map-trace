import { LOCAL_ACCOUNTS } from "../src/local-accounts.ts";

const ALREADY_EXISTS = 409;

/** The emulator skips the security rules for this token. */
export const EMULATOR_ADMIN = { authorization: "Bearer owner" };

interface EmulatorProject {
  /** The address of the Firestore emulator. */
  emulatorUrl: string;
  projectId: string;
}

/** The start of the name of each document in the project. */
export const documentsRoot = (projectId: string) => `projects/${projectId}/databases/(default)/documents`;

/** The REST address of the documents of the project. */
export const documentsUrl = ({ emulatorUrl, projectId }: EmulatorProject) =>
  `${emulatorUrl}/v1/${documentsRoot(projectId)}`;

/**
 * Sets the `list` mode and gives the fake admin and the fake user access. All of it is one commit that needs an empty
 * place for each document, so saved data never changes. Returns false if a document was there.
 */
export async function seedLocalAccess(project: EmulatorProject): Promise<boolean> {
  const documents: [path: string, field: string, value: string][] = [
    ["config/access", "mode", "list"],
    ...LOCAL_ACCOUNTS.flatMap(({ email, role }): [string, string, string][] =>
      role ? [[`access/${email}`, "role", role]] : [],
    ),
  ];
  const response = await fetch(`${documentsUrl(project)}:commit`, {
    method: "POST",
    headers: { ...EMULATOR_ADMIN, "content-type": "application/json" },
    body: JSON.stringify({
      writes: documents.map(([path, field, value]) => ({
        update: {
          name: `${documentsRoot(project.projectId)}/${path}`,
          fields: { [field]: { stringValue: value } },
        },
        currentDocument: { exists: false },
      })),
    }),
  });
  if (response.ok) return true;
  if (response.status === ALREADY_EXISTS) return false;
  throw new Error(`The seed failed: ${response.status} ${await response.text()}`);
}
