/**
 * The devices page: the computers that run Eva with this vault, the hub first, the browsers that may
 * open Eva on this computer, and the notifications of this browser.
 */
import { useEffect, useState, type ReactElement } from "react";
import { api, type ComputerSummary } from "../api/api.ts";
import { computerDetail } from "./device-words.ts";
import { DevicesPanel } from "./DevicesPanel.tsx";
import { Icon } from "../ui/icons.tsx";
import { ProgressBar } from "../ui/Loading.tsx";
import { PushCard } from "../alerts/PushCard.tsx";
import { Card, errorText, type SettingsContext } from "../settings/SettingsParts.tsx";

export function DevicesSection({ context }: { readonly context: SettingsContext }): ReactElement {
  return (
    <>
      <ComputersCard context={context} />
      <DevicesPanel onChanged={context.notify} onLoggedOut={context.onLoggedOut} />
      <PushCard context={context} />
    </>
  );
}

/** The card id stays "machine", so old links, the search and the "?" still reach it. */
function ComputersCard({ context }: { readonly context: SettingsContext }): ReactElement {
  /** Null while it loads, and an error text when the read failed. */
  const [computers, setComputers] = useState<ComputerSummary[] | string | null>(null);
  const role = context.status?.role;
  const hub = context.status?.hub;

  // A new hub, from here or from another computer, changes the list.
  useEffect(() => {
    let current = true;
    // Only the newest read counts, so a slow answer never hides a newer hub.
    api.computers().then(
      (list) => current && setComputers(list),
      (error: unknown) => current && setComputers(errorText(error)),
    );
    return () => {
      current = false;
    };
  }, [role, hub]);

  const becomeHub = async (): Promise<void> => {
    try {
      context.setStatus(await api.becomeHub());
    } catch (error) {
      context.notify(errorText(error));
    }
  };

  return (
    <Card
      item="machine"
      title="Computers"
      description="Each computer that runs Eva with this vault. The hub is the one that runs Telegram and Eva's work."
    >
      {computers === null ? (
        <ProgressBar label="Reading the computers…" />
      ) : typeof computers === "string" ? (
        <div className="field-hint">Eva could not read the computers: {computers}</div>
      ) : (
        <ul className="device-list" aria-label="Computers">
          {computers.map((computer) => (
            <li key={computer.name}>
              <span className="device-icon">
                <Icon name={computer.role === "hub" ? "home" : "laptop"} />
              </span>
              <span className="device-text">
                <b>{computer.name}</b>
                <span className="device-detail">{computerDetail(computer)}</span>
              </span>
              {computer.role === "hub" && <span className="pill">Hub</span>}
              {computer.current && <span className="pill live">This one</span>}
            </li>
          ))}
        </ul>
      )}
      {role === "satellite" && (
        <div className="button-row">
          <button onClick={() => void becomeHub()}>Make this machine the hub</button>
        </div>
      )}
    </Card>
  );
}
