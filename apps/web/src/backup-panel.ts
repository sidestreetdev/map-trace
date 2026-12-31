import { assertBackupSize, buildBackup, toBackupText } from "@map-trace/core/backup";
import { readTraceImport, type TraceImport } from "@map-trace/core/backup-import";
import type { DamagedTrace, ImportCounts, TraceApi } from "./api.ts";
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

const describeCounts = ({ addedTraces, skippedTraces, addedGroups, skippedGroups }: ImportCounts) =>
  `Added ${countOf(addedTraces, "trace")} and ${countOf(addedGroups, "group")}. ` +
  `Skipped ${countOf(skippedTraces, "trace")} and ${countOf(skippedGroups, "group")} that you already have.`;

export interface BackupPanelOptions {
  api: TraceApi;
  /** The address of the account that gets the imported traces. */
  email: string | undefined;
  /** Runs after each import, also after one that stopped in the middle. */
  onImported: () => void;
}

/** The controls for a backup of all traces. They keep their state while the list view is closed. */
export function createBackupPanel({ api, email, onImported }: BackupPanelOptions): HTMLElement {
  const status = element("p", { className: "muted", testId: "backup-status", role: "status" });
  const error = element("p", { className: "error", testId: "backup-error", role: "alert" });
  const confirmation = element("div", { className: "confirm", testId: "backup-confirm", hidden: true });
  const exportButton = element("button", {
    textContent: "Export all traces",
    testId: "backup-export",
    onclick: () => run("Exporting…", "Could not export the traces", exportAll),
  });
  const fileInput = element("input", {
    type: "file",
    accept: ".json,application/json",
    hidden: true,
    testId: "backup-file",
    onchange: () => {
      const file = fileInput.files?.[0];
      if (file) run("Checking the file…", "Could not use this file", () => checkFile(file));
    },
  });
  const importButton = element("button", {
    textContent: "Import a backup",
    testId: "backup-import",
    onclick: () => {
      // Without this, the same file again causes no change event.
      fileInput.value = "";
      fileInput.click();
    },
  });

  /** Runs one task at a time. The task gives the text of its result. */
  async function run(progress: string, failure: string, task: () => Promise<string>) {
    exportButton.disabled = importButton.disabled = true;
    confirmation.hidden = true;
    status.textContent = progress;
    error.textContent = "";
    try {
      status.textContent = await task();
    } catch (err) {
      status.textContent = "";
      error.textContent = `${failure}:\n${(err as Error).message}`;
    } finally {
      exportButton.disabled = importButton.disabled = false;
    }
  }

  async function exportAll() {
    const now = new Date();
    const backup = buildBackup(await api.loadAll(), now);
    saveFile(`map-trace-backup-${now.toISOString().slice(0, 10)}.json`, toBackupText(backup));
    const counts = `${countOf(backup.traces.length, "trace")} and ${countOf(backup.groups.length, "group")}`;
    return `Exported ${counts}.${describeDamaged(api.damagedTraces())}`;
  }

  async function checkFile(file: File) {
    assertBackupSize(file.size);
    askBeforeImport(file.name, readTraceImport(await file.text(), { now: Date.now() }));
    return "";
  }

  function askBeforeImport(fileName: string, data: TraceImport) {
    const counts = `${countOf(data.traces.length, "trace")} and ${countOf(data.groups.length, "group")}`;
    const close = () => {
      confirmation.hidden = true;
    };
    confirmation.replaceChildren(
      element("p", {
        textContent:
          `"${fileName}" has ${counts}, exported on ${data.exportedAt.slice(0, 10)}. Import them into ${email}? ` +
          "The import skips each trace and group that you already have. You cannot undo it.",
      }),
      element("div", { className: "row end" }, [
        element("button", { textContent: "Cancel", testId: "backup-cancel", onclick: close }),
        element("button", {
          className: "primary",
          textContent: "Import",
          testId: "backup-import-yes",
          onclick: () => run("Importing…", "The import stopped", () => importAll(data)),
        }),
      ]),
    );
    confirmation.hidden = false;
  }

  async function importAll(data: TraceImport) {
    let addedCount = 0;
    try {
      const counts = await api.importTraces?.(data, ({ addedTraces, skippedTraces }) => {
        addedCount = addedTraces;
        status.textContent = `Importing… ${addedTraces + skippedTraces} of ${countOf(data.traces.length, "trace")}`;
      });
      return counts ? describeCounts(counts) : "";
    } catch (err) {
      const reason = (err as Error).message;
      throw new Error(
        `${reason}\nAdded ${countOf(addedCount, "trace")}. To add the rest, import the same file again.`,
        { cause: err },
      );
    } finally {
      onImported();
    }
  }

  return element("section", { className: "backup", testId: "backup" }, [
    element(
      "div",
      { className: "row" },
      api.importTraces ? [exportButton, importButton, fileInput] : [exportButton],
    ),
    confirmation,
    status,
    error,
  ]);
}
