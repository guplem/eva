/** The zone that a chat uses: the setting when it is a zone that `Intl` knows, else the computer's. */
export function effectiveTimeZone(setting: string | null): string {
  if (setting !== null) {
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: setting });
      return setting;
    } catch {
      // A bad zone from another computer falls back below.
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
