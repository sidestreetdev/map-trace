// `make dev` runs this in the web container.
import { seedLocalAccess } from "./local-access.ts";

const isNew = await seedLocalAccess("http://emulators:8085");
process.stdout.write(
  isNew ? "Added the access of the fake accounts.\n" : "Kept the saved access data of the emulator.\n",
);
