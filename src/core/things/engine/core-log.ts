/** The handler that receives each warning of the engine, as `CoreLog.onWarning` in the original. */
export type CoreWarningHandler = (message: string) => void;

/**
 * The single place where the engine reports a warning. It has no logger of its own: a host sets [onWarning]
 * once at startup. By default the warnings go nowhere, as in a release build of the original.
 */
export const coreLog: { onWarning: CoreWarningHandler } = {
  onWarning: () => undefined,
};

export function warning(message: string): void {
  coreLog.onWarning(message);
}

export function warningIf(condition: boolean, message: string): void {
  if (condition) warning(message);
}
