/**
 * Eva's own Google Calendar, for the events of the person's Things (#1414). Eva creates the calendar, finds it by its
 * ID, and lists, writes and deletes its events with her own Google login. The sync in `things/thing-calendar.ts`
 * sees only the plain shapes of its port, never Google's format.
 */
import { EvaError } from "../../shared/errors.ts";
import type {
  CalendarAccess,
  CalendarEventCopy,
  CalendarEventData,
  EventMoment,
  ThingCalendarPort,
} from "../things/thing-calendar.ts";
import { googleAccessTokenOrNull, type GoogleCheckInputs } from "./google-check.ts";
import { googleUrls } from "./google-login.ts";
import { googleText as text, isDay, readGooglePages } from "./google-reads.ts";

export type GoogleThingCalendarInputs = Omit<GoogleCheckInputs, "readServices">;

export interface GoogleThingCalendarOptions {
  /** Read at each call, so a change in Settings applies at once. */
  readonly inputs: () => GoogleThingCalendarInputs;
  readonly now: () => Date;
}

/** The private property of an event that names its Thing. */
const thingProperty = "evaThing";
const requestTimeoutMs = 30_000;
/** A token lives an hour. One pass makes many calls, and each must not ask Google for a new token. */
const tokenLifeMs = 5 * 60_000;
const maxPages = 10;

interface GoogleEvent {
  readonly id?: unknown;
  readonly etag?: unknown;
  readonly status?: unknown;
  readonly summary?: unknown;
  readonly start?: { readonly date?: unknown; readonly dateTime?: unknown };
  readonly end?: { readonly date?: unknown; readonly dateTime?: unknown };
  readonly extendedProperties?: { readonly private?: Readonly<Record<string, unknown>> };
}

export class GoogleThingCalendar implements ThingCalendarPort {
  private readonly options: GoogleThingCalendarOptions;
  private token: { readonly login: string; readonly value: string; readonly at: number } | null;

  constructor(options: GoogleThingCalendarOptions) {
    this.options = options;
    this.token = null;
  }

  async access(): Promise<CalendarAccess> {
    const inputs = this.options.inputs();
    if (!inputs.config.services.includes("calendar") || inputs.config.email === null) return "calendarOff";
    // A lower level gives no scope that can write to the calendar.
    if (inputs.config.access.calendar !== "full") return "readOnly";
    return (await this.accessToken()) === null ? "logIn" : "ready";
  }

  account(): string | null {
    return this.options.inputs().config.email;
  }

  async calendarExists(calendarId: string): Promise<boolean> {
    const answer = await this.call("GET", `/calendar/v3/calendars/${encodeURIComponent(calendarId)}`, null);
    return answer !== null;
  }

  async createCalendar(name: string, timeZone: string): Promise<string> {
    const answer = (await this.call("POST", "/calendar/v3/calendars", { summary: name, timeZone })) as {
      id?: unknown;
    } | null;
    const id = text(answer?.id);
    if (id === null) throw new EvaError("google_failed", "Google sent an answer that Eva cannot read.");
    return id;
  }

  async events(calendarId: string): Promise<readonly CalendarEventCopy[]> {
    const accessToken = await this.requiredToken();
    const items = await readGooglePages<GoogleEvent>({
      baseUrl: this.options.inputs().baseUrl,
      accessToken,
      path: eventsPath(calendarId),
      query: new URLSearchParams({ maxResults: "2500" }),
      maxPages,
      what: "Eva's calendar",
    }).catch((error: unknown) => {
      // The read gives no status: a token that lost its right must not live on for the rest of its cache time.
      this.token = null;
      throw error;
    });
    return items.flatMap((item) => {
      const copy = copyOf(item);
      return copy === null ? [] : [copy];
    });
  }

  async event(calendarId: string, eventId: string): Promise<CalendarEventCopy | null> {
    const answer = await this.call("GET", `${eventsPath(calendarId)}/${encodeURIComponent(eventId)}`, null);
    return answer === null ? null : copyOf(answer as GoogleEvent);
  }

  async createEvent(calendarId: string, data: CalendarEventData): Promise<CalendarEventCopy> {
    const answer = await this.call("POST", `${eventsPath(calendarId)}?sendUpdates=none`, googleEvent(data, false));
    const copy = answer === null ? null : copyOf(answer as GoogleEvent);
    if (copy === null) throw new EvaError("google_failed", "Google sent an answer that Eva cannot read.");
    return copy;
  }

  async changeEvent(calendarId: string, eventId: string, data: CalendarEventData): Promise<CalendarEventCopy | null> {
    const answer = await this.call(
      "PATCH",
      `${eventsPath(calendarId)}/${encodeURIComponent(eventId)}?sendUpdates=none`,
      googleEvent(data, true),
    );
    return answer === null ? null : copyOf(answer as GoogleEvent);
  }

  async deleteEvent(calendarId: string, eventId: string): Promise<void> {
    await this.call("DELETE", `${eventsPath(calendarId)}/${encodeURIComponent(eventId)}?sendUpdates=none`, null);
  }

  private async accessToken(): Promise<string | null> {
    const inputs = this.options.inputs();
    // A change of the account, the login folder or the level needs a new token.
    const login = JSON.stringify([inputs.config.email, inputs.credentialsFolder, inputs.config.access.calendar]);
    const now = this.options.now().getTime();
    if (this.token?.login === login && now - this.token.at < tokenLifeMs) return this.token.value;
    const value = await googleAccessTokenOrNull(inputs);
    this.token = value === null ? null : { login, value, at: now };
    return value;
  }

  private async requiredToken(): Promise<string> {
    const token = await this.accessToken();
    if (token === null) throw new EvaError("google_failed", "Eva has no Google login that can change the calendar.");
    return token;
  }

  /**
   * One call to Google Calendar. Null when Google answers that the item is gone (404 or 410), and for a delete with
   * no body. Throws `google_failed` with only the status, never Google's text.
   */
  private async call(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    address: string,
    body: Readonly<Record<string, unknown>> | null,
  ): Promise<unknown> {
    const accessToken = await this.requiredToken();
    let response: Response;
    try {
      response = await fetch(`${googleUrls(this.options.inputs().baseUrl).api}${address}`, {
        method,
        headers: {
          authorization: `Bearer ${accessToken}`,
          ...(body === null ? {} : { "content-type": "application/json" }),
        },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
    } catch (error) {
      throw new EvaError("google_failed", "Eva could not reach Google. Check the machine's internet connection.", {
        cause: error,
      });
    }
    if (response.status === 404 || response.status === 410) return null;
    // A new login can fix a token that lost its right, so the next call asks for a new one.
    if (response.status === 401) this.token = null;
    if (!response.ok)
      throw new EvaError("google_failed", `Google refused a call to Eva's calendar (HTTP ${String(response.status)}).`);
    return (await response.json().catch(() => null)) as unknown;
  }
}

function eventsPath(calendarId: string): string {
  return `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
}

/** Google's fields of an event of a Thing: one popup at its start, and the Thing's id in a private property. */
function googleEvent(data: CalendarEventData, patch: boolean): Record<string, unknown> {
  // A patch merges `start` and `end`: the day of an all-day event must go, or Google keeps both.
  const noDay = patch ? { date: null } : {};
  return {
    summary: data.title,
    description: data.description,
    start: { dateTime: data.startAt, timeZone: data.timeZone, ...noDay },
    end: { dateTime: data.endAt, timeZone: data.timeZone, ...noDay },
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] },
    extendedProperties: { private: { [thingProperty]: data.thingId } },
  };
}

/** The event in the port's shape, or null for a cancelled event or one that Eva cannot read. */
function copyOf(item: GoogleEvent): CalendarEventCopy | null {
  const id = text(item.id);
  const etag = text(item.etag);
  if (id === null || etag === null || item.status === "cancelled") return null;
  const start = momentOf(item.start);
  const end = momentOf(item.end);
  if (start === null || end === null) return null;
  return {
    id,
    etag,
    // Google gives no title for an event with none.
    title: text(item.summary) ?? "",
    start,
    end,
    thingId: text(item.extendedProperties?.private?.[thingProperty]),
  };
}

function momentOf(moment: GoogleEvent["start"]): EventMoment | null {
  const at = text(moment?.dateTime);
  if (at !== null) return { at };
  const day = text(moment?.date);
  return day !== null && isDay(day) ? { day } : null;
}
