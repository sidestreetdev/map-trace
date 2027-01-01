// `make dev` runs this in the web container.
import { LOCAL_PROJECT_ID } from "../src/local-project.ts";
import { seedLocalAccess } from "./local-access.ts";

const isNew = await seedLocalAccess({
  emulatorUrl: "http://emulators:8085",
  projectId: LOCAL_PROJECT_ID,
});
process.stdout.write(
  isNew ? "Added the access of the fake accounts.\n" : "Kept the saved access data of the emulator.\n",
);
