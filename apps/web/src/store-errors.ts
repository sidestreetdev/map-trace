// No Firebase import here, so the app can recognize these errors in a build without Firebase.

/** A call to the trace store failed. The message is for the user. */
export class TraceStoreError extends Error {
  override readonly name: string = "TraceStoreError";
}

/** A different tab, device, or person saved the trace after the user opened it. */
export class TraceConflictError extends TraceStoreError {
  override readonly name = "TraceConflictError";

  constructor(options?: ErrorOptions) {
    super("This trace was changed somewhere else. Open it again to see the changes.", options);
  }
}
