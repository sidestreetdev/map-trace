import { buildBackup, toBackupText } from "@map-trace/core/backup";
import type { DamagedTrace, TraceApi } from "./api.ts";
import { element } from "./session-screens.ts";

const DOWNLOAD_URL_LIFETIME_MS = 60_000;

const countOf = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function saveFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  element("a", { href: url, download: name }).click();
  // The browser can still read the file after the click.
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
}

function describeDamaged(damaged: DamagedTrace[]): string {
  if (damaged.length === 0) return "";
  const names = damaged.map(({ name }) => (name === null ? "a trace without a readable name" : `"${name}"`));
  return ` The file does not have these damaged traces: ${names.join(", ")}.`;
}

/** The controls for a backup of all traces. They keep their state while the list view is closed. */
export function createBackupPanel(api: TraceApi): HTMLElement {
  const status = element("p", { className: "muted", testId: "backup-status", role: "status" });
  const error = element("p", { className: "error", testId: "backup-error", role: "alert" });
  const exportButton = element("button", {
    textContent: "Export all traces",
    testId: "backup-export",
    onclick: exportAll,
  });

  async function exportAll() {
    exportButton.disabled = true;
    status.textContent = "Exporting…";
    error.textContent = "";
    try {
      const now = new Date();
      const backup = buildBackup(await api.loadAll(), now);
      saveFile(`map-trace-backup-${now.toISOString().slice(0, 10)}.json`, toBackupText(backup));
      const counts = `${countOf(backup.traces.length, "trace")} and ${countOf(backup.groups.length, "group")}`;
      status.textContent = `Exported ${counts}.${describeDamaged(api.damagedTraces())}`;
    } catch (err) {
      status.textContent = "";
      error.textContent = `Could not export the traces: ${(err as Error).message}`;
    } finally {
      exportButton.disabled = false;
    }
  }

  return element("section", { className: "backup", testId: "backup" }, [
    element("div", { className: "row" }, [exportButton]),
    status,
    error,
  ]);
}
