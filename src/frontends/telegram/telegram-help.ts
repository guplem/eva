/**
 * /help and /start: a button for each main action, one tap away, and the whole command list as
 * text, since some commands take words.
 */
import { button, type InlineButton } from "./telegram-buttons.ts";

/** The main actions, as their command names. A press runs the same handler as the command. */
const helpActions = ["new", "chats", "stop", "status", "link", "sync", "update"] as const;
type HelpAction = (typeof helpActions)[number];

const labels: Readonly<Record<HelpAction, string>> = {
  new: "New chat",
  chats: "Chats",
  stop: "Stop",
  status: "Status",
  link: "Link",
  sync: "Sync",
  update: "Update",
};

const buttonsPerRow = 3;

export function isHelpAction(name: string): name is HelpAction {
  return (helpActions as readonly string[]).includes(name);
}

export function helpKeyboard(): { inline_keyboard: InlineButton[][] } {
  const rows: InlineButton[][] = [];
  for (let start = 0; start < helpActions.length; start += buttonsPerRow)
    rows.push(helpActions.slice(start, start + buttonsPerRow).map((action) => button(labels[action], `h:${action}`)));
  return { inline_keyboard: rows };
}

export function helpText(commands: readonly { command: string; description: string }[]): string {
  return [
    "Press a button, or send a command:",
    ...commands.map((command) => `/${command.command}: ${command.description}`),
  ].join("\n");
}
