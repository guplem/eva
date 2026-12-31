/**
 * Eva's own line icons, drawn for her: no icon library. The EVE design reference
 * (`const P` in docs/design/eve/reference.html) holds the same drawings: change both together.
 * Emoji look different on each system and ignore the theme, so the page draws its own icons.
 */
import type { ReactElement } from "react";

const drawings = {
  chat: <path d="M20.5 12a8 8 0 0 1-11.7 7.1L4 20l1-4.4A8 8 0 1 1 20.5 12z" />,
  folder: <path d="M3 7.5A2 2 0 0 1 5 5.5h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  briefcase: (
    <>
      <rect x="3.5" y="7.5" width="17" height="12" rx="2" />
      <path d="M9 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v1.5M3.5 12.5h17" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  gear: (
    <>
      <path d="M3.88 16.7A9.29 9.29 0 0 1 2.94 14.42l1.57-1.97a7.65 7.65 0 0 1 0-.9l-1.57-1.97a9.32 9.32 0 0 1 .94-2.28l2.5-.28a7.59 7.59 0 0 1 .64-.64l.28-2.5A9.29 9.29 0 0 1 9.58 2.94l1.97 1.57a7.65 7.65 0 0 1 .9 0l1.97-1.57a9.32 9.32 0 0 1 2.28.94l.28 2.5a7.59 7.59 0 0 1 .64.64l2.5.28a9.29 9.29 0 0 1 .94 2.28l-1.57 1.97a7.65 7.65 0 0 1 0 .9l1.57 1.97a9.32 9.32 0 0 1-.94 2.28l-2.5.28a7.59 7.59 0 0 1-.64.64l-.28 2.5a9.29 9.29 0 0 1-2.28.94l-1.97-1.57a7.65 7.65 0 0 1-.9 0l-1.97 1.57a9.32 9.32 0 0 1-2.28-.94l-.28-2.5a7.59 7.59 0 0 1-.64-.64z" />
      <circle cx="12" cy="12" r="3.75" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20 20l-4.2-4.2" />
    </>
  ),
  /** An arrow up: the message leaves the box. A line icon, so the Send button matches the rest of its row. */
  send: <path d="M12 19V5.5M6 11l6-6 6 6" />,
  clip: <path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4l7.6-7.6" />,
  camera: (
    <>
      <path d="M3.5 8.5a2 2 0 0 1 2-2h2.5l1.5-2h5l1.5 2h2.5a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="9" cy="9.5" r="1.5" />
      <path d="M20.5 15.5l-4.5-4.5-8.5 8.5" />
    </>
  ),
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  ban: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M6 18L18 6" />
    </>
  ),
  file: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </>
  ),
  pen: <path d="M4 20h4L19 9l-4-4L4 16z" />,
  term: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="3" />
      <path d="M7 10l3 2.5L7 15M12.5 15H17" />
    </>
  ),
  fork: (
    <>
      <circle cx="6" cy="5.5" r="2" />
      <circle cx="18" cy="5.5" r="2" />
      <circle cx="12" cy="18.5" r="2" />
      <path d="M6 7.5v1.5a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7.5M12 12v4.5" />
    </>
  ),
  branch: (
    <>
      <circle cx="6" cy="6" r="2" />
      <circle cx="6" cy="18" r="2" />
      <circle cx="18" cy="8" r="2" />
      <path d="M6 8v8M18 10a6 6 0 0 1-6 6H8" />
    </>
  ),
  sync: (
    <>
      <path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3" />
      <path d="M18 3v4h-4M6 21v-4h4" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1.3" />
      <circle cx="12" cy="12" r="1.3" />
      <circle cx="19" cy="12" r="1.3" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  back: <path d="M15 5l-7 7 7 7" />,
  bolt: <path d="M13 3L5 13.5h6L10 21l8-10.5h-6z" />,
  shield: (
    <>
      <path d="M12 3l7.5 3v6c0 4.5-3.2 7.8-7.5 9-4.3-1.2-7.5-4.5-7.5-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
      <path d="M11 18.5h2" />
    </>
  ),
  laptop: (
    <>
      <rect x="4.5" y="5" width="15" height="10" rx="1.5" />
      <path d="M2.5 19h19" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4M12 17v.01" />
    </>
  ),
  "wifi-off": (
    <path d="M3 3l18 18M8.5 16a5 5 0 0 1 7 0M5 12.5a10 10 0 0 1 5-2.6M14.5 10a10 10 0 0 1 4.5 2.5M2 9a15 15 0 0 1 4-2.6M11 5.6A15 15 0 0 1 22 9" />
  ),
  download: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2.5" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  bell: (
    <>
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l8-8M16 7l2 2M14 9l2 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15" rx="3" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  down: <path d="M6 9l6 6 6-6" />,
  up: <path d="M6 15l6-6 6 6" />,
  restart: (
    <>
      <path d="M4 12a8 8 0 1 0 2.3-5.6" />
      <path d="M4 4v4h4" />
    </>
  ),
  palette: (
    <>
      <path d="M12 18a2.25 2.25 0 0 1 2.25-2.25h4.33a2.25 2.25 0 0 0 2.19-1.75A9.05 9.05 0 0 0 21 11.92c-.04-4.95-4.14-8.97-9.09-8.92a9 9 0 0 0-8.91 9c0 3.92 2.51 6.89 6 8.12A2.25 2.25 0 0 0 12 18z" />
      <circle cx="12" cy="7.13" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="7.88" cy="9.38" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="7.88" cy="14.63" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="16.13" cy="9.38" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  trash: (
    <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5A1.5 1.5 0 0 0 9 21h6a1.5 1.5 0 0 0 1.5-1.5l1-12.5M10 11v6M14 11v6" />
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8v.01" />
    </>
  ),
  /** A question mark in a ring: open the guide at the part that explains this place. */
  help: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17v.01" />
    </>
  ),
  /** An open book: the guide. */
  book: <path d="M12 6.5C10 5 7 4.5 3.5 5v13.5C7 18 10 18.5 12 20c2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5V20" />,
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />,
  link: (
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2" />
  ),
  forward: <path d="M5 12h14M13 6l6 6-6 6" />,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  pause: <path d="M9 6v12M15 6v12" />,
  speaker: (
    <>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </>
  ),
  home: <path d="M4 10.5L12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-6H9v6H5.5A1.5 1.5 0 0 1 4 19z" />,
  chart: <path d="M4 4v16h16M8 15l3.5-4 3 2.5L20 7" />,
  /** Four tiles: arrange the widgets of the home page. */
  tiles: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </>
  ),
  /** Four arrows from the centre: a box that the person can drag to another place. */
  move: (
    <path d="M12 4v16M4 12h16M12 4l-2.5 2.5M12 4l2.5 2.5M12 20l-2.5-2.5M12 20l2.5-2.5M4 12l2.5-2.5M4 12l2.5 2.5M20 12l-2.5-2.5M20 12l-2.5 2.5" />
  ),
  /** An arrow to a corner: drag it to change the size of a box. */
  resize: <path d="M19 10v9h-9M19 19L9 9" />,
  /** The corners of a frame point out: make the file preview fill the page. */
  expand: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  /** The corners point in: give the page back to the folders. */
  shrink: <path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />,
  /** A line that turns back to the left: break the long lines of a file to fit the width. */
  wrap: <path d="M4 6h16M4 12h13a3 3 0 0 1 0 6h-4M15 16l-2 2 2 2M4 18h5" />,
  /** A page with lines of text: show the formatted view of a file. */
  formatted: (
    <>
      <rect x="4.5" y="3.5" width="15" height="17" rx="2.5" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  /** Two angle brackets: show the raw source of a file. */
  code: <path d="M9 7l-5 5 5 5M15 7l5 5-5 5" />,
  /** A frame with a column at its right side: hide or show the chat details. */
  panel: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M14.5 4.5v15" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
    </>
  ),
  /** A bookmark: keep a page of a chat (#1130). */
  bookmark: <path d="M7 3.5h10a1 1 0 0 1 1 1v16l-6-4-6 4v-16a1 1 0 0 1 1-1z" />,
  /** A push pin: keep a page of a chat in view beside it (#1130). */
  pin: (
    <>
      <path d="M9 3.5h6M10 3.5v6l-3.5 4h11L14 9.5v-6" />
      <path d="M12 13.5v7" />
    </>
  ),
  /** A favorite. The page fills it when the path is one. */
  star: <path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.15 1 5.85L12 16.9l-5.25 2.8 1-5.85L3.5 9.7l5.9-.9z" />,
  /** A slash in a key: the menu of text actions and saved prompts in the message box. */
  command: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
      <path d="M14 8l-4 8" />
    </>
  ),
  /** A magic wand: a text action changes the typed text. */
  wand: <path d="M4 20L15 9M13 7l4 4M18.5 2.5v3M17 4h3M20.5 12v2.5M19.25 13.25h2.5M7.5 3.5v2.5M6.25 4.75h2.5" />,
  /** A clipboard with lines: a saved prompt, a text kept to use again. */
  clipboard: (
    <>
      <rect x="5" y="4.5" width="14" height="16" rx="2.5" />
      <path d="M9 4.5v-1h6v1M9 10.5h6M9 14.5h4" />
    </>
  ),
  /** Two fields, one with a word in it: the form of a Thing (#1570). */
  form: (
    <>
      <rect x="3.5" y="4" width="17" height="6.5" rx="2" />
      <rect x="3.5" y="13.5" width="17" height="6.5" rx="2" />
      <path d="M7 7.25h4" />
    </>
  ),
  /** A box with a check: things to do. One large mark, so it does not read as the steps of `case` (#1569). */
  todo: (
    <>
      <path d="M20.5 11.5V18a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 18V6A2.5 2.5 0 0 1 6 3.5h9.5" />
      <path d="M8.5 11.5l3.5 3.5L21 5.5" />
    </>
  ),
  /** A box with a lid: a chat that leaves the list but stays. */
  archive: (
    <>
      <rect x="3.5" y="4.5" width="17" height="4.5" rx="1.5" />
      <path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4" />
    </>
  ),
  /** A list of steps, two of them done: a case moves step by step to its end. */
  case: <path d="M4 6.5l1.5 1.5 3-3M11.5 7H20M4 12.5l1.5 1.5 3-3M11.5 13H20M5 18.5h2M11.5 19H20" />,
  /** Two heads, so it does not read as the one person of `user`. */
  people: (
    <>
      <circle cx="9" cy="8.5" r="3.25" />
      <path d="M3 20a6 6 0 0 1 12 0M15.5 5.3a3.25 3.25 0 0 1 0 6.4M17.5 14.4A6 6 0 0 1 21 20" />
    </>
  ),
  /** An open carton: a thing that the person owns. */
  box: (
    <>
      <rect x="4" y="9" width="16" height="11" rx="1.5" />
      <path d="M4 9l2-4.5h12L20 9M12 4.5V9M10 13h4" />
    </>
  ),
  paw: (
    <>
      <circle cx="6" cy="10.5" r="1.75" />
      <circle cx="9.75" cy="6.25" r="1.75" />
      <circle cx="14.25" cy="6.25" r="1.75" />
      <circle cx="18" cy="10.5" r="1.75" />
      <path d="M12 12c-2.6 0-5 3.2-5 5.6 0 1.5 1.2 2.4 2.6 2.1l1.3-.3a5 5 0 0 1 2.2 0l1.3.3c1.4.3 2.6-.6 2.6-2.1 0-2.4-2.4-5.6-5-5.6z" />
    </>
  ),
  /** Two spans that overlap in time: a period of life, such as a job or a home. */
  timeline: (
    <>
      <rect x="3.5" y="6" width="11" height="4.5" rx="2.25" />
      <rect x="9.5" y="13.5" width="11" height="4.5" rx="2.25" />
    </>
  ),
  /* The icons of the sound palettes: each one shows what inspired its palette. */
  /** Coin: the bubbles of a payment app. */
  bubbles: (
    <>
      <circle cx="9" cy="14.5" r="5.5" />
      <circle cx="17" cy="7" r="3" />
      <circle cx="18" cy="16" r="1.8" />
      <path d="M6.3 12.6a3 3 0 0 1 2-1.9" />
    </>
  ),
  /** Orbit: a planet and its ring. */
  orbit: (
    <>
      <circle cx="12" cy="12" r="4.5" />
      <path d="M7.6 9.4C4 9.9 2 11 2.4 12.4c.6 2 5.6 2.6 11.2 1.4s9.4-3.6 8.9-5.6c-.3-1.1-2.1-1.6-4.6-1.5" />
    </>
  ),
  /** Fluent: the four panes of a window. */
  panes: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </>
  ),
  /** Kalimba: metal tines over a sound hole, the middle one longest. */
  kalimba: (
    <>
      <path d="M4.5 5h15l-1.6 14a1.5 1.5 0 0 1-1.5 1.3H7.6a1.5 1.5 0 0 1-1.5-1.3z" />
      <path d="M8.5 5v5M12 5v7.5M15.5 5v5" />
      <circle cx="12" cy="16.5" r="1.4" />
    </>
  ),
  /** Halo: a light that spreads out, as the sound of the palette. */
  halo: (
    <>
      <circle cx="12" cy="12" r="2.5" />
      <path d="M8 8a5.7 5.7 0 0 0 0 8M16 8a5.7 5.7 0 0 1 0 8M5 5a9.9 9.9 0 0 0 0 14M19 5a9.9 9.9 0 0 1 0 14" />
    </>
  ),
  /** Aurora: waves of light in the sky. */
  aurora: <path d="M3 8c3-3 6 3 9 0s6-3 9 0M3 13c3-3 6 3 9 0s6-3 9 0M3 18c3-3 6 3 9 0s6-3 9 0" />,
  /** Crystal: a cut gem, as glass bells. */
  gem: (
    <>
      <path d="M7 4h10l4 5-9 11L3 9z" />
      <path d="M3 9h18M9.5 4L8 9l4 11 4-11-1.5-5" />
    </>
  ),
  /** Pulse: one short beat on a flat line. */
  pulse: <path d="M3 12h4l2-5 3 10 2.5-7 1.5 2h5" />,
  /** Blocks: one block of a block game. */
  cube: (
    <>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M4 7.5l8 4.5 8-4.5M12 12v9" />
    </>
  ),
  /**
   * EVE: the visor of the app icon, in her colours. An outline drawing of her head read as "⊖" at
   * 14 px, so this one icon is filled. The thin edge keeps the black visor visible on a dark page.
   */
  eve: (
    <>
      <path
        d="M12 3A10 9.9 0 0 1 22 12.9A9.2 8.1 0 0 1 12.8 21H11.2A9.2 8.1 0 0 1 2 12.9A10 9.9 0 0 1 12 3z"
        style={{ fill: "var(--visor2)", stroke: "var(--line)", strokeWidth: 1 }}
      />
      <ellipse
        cx="7.8"
        cy="12"
        rx="2.7"
        ry="1.7"
        transform="rotate(14 7.8 12)"
        style={{ fill: "var(--eye)", stroke: "none" }}
      />
      <ellipse
        cx="16.2"
        cy="12"
        rx="2.7"
        ry="1.7"
        transform="rotate(-14 16.2 12)"
        style={{ fill: "var(--eye)", stroke: "none" }}
      />
    </>
  ),
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof drawings;

export const iconNames = Object.keys(drawings) as readonly IconName[];

/**
 * One line icon in the colour of the text around it.
 * Give a `label` only when the icon says something that no text next to it says.
 */
export function Icon({
  name,
  label,
  className,
}: {
  readonly name: IconName;
  readonly label?: string;
  readonly className?: string;
}): ReactElement {
  const naming = label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label };
  return (
    <svg
      className={className === undefined ? "icon" : `icon ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...naming}
    >
      {drawings[name]}
    </svg>
  );
}
