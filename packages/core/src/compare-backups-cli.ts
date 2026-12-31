// `make compare-backups` runs this file. It prints each difference between two backups.
// Node.js runs it without a build, so its imports must not load @map-trace/geo, which needs one.
import { readFileSync } from "node:fs";
import { type Backup, InvalidBackupError, parseBackup } from "./backup.ts";
import { compareBackups } from "./compare-backups.ts";

const [oldPath, newPath] = process.argv.slice(2);
if (!oldPath || !newPath) throw new Error("Give the path of the old backup and the path of the new backup.");

function readBackup(label: string, path: string): Backup {
  try {
    return parseBackup(readFileSync(path, "utf8"));
  } catch (err) {
    if (!(err instanceof InvalidBackupError)) throw err;
    console.error(`The ${label} file has problems:\n${err.message}`);
    process.exit(1);
  }
}

const before = readBackup("old", oldPath);
const after = readBackup("new", newPath);
const differences = compareBackups(before, after);
console.log(`Old file: ${before.traces.length} traces, ${before.groups.length} groups`);
console.log(`New file: ${after.traces.length} traces, ${after.groups.length} groups`);
if (differences.length === 0) {
  console.log("No differences");
} else {
  console.log(`Differences: ${differences.length}`);
  for (const line of differences) console.log(`- ${line}`);
  process.exitCode = 1;
}
