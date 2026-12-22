/** The access page: phone access with Tailscale, and the Tailscale accounts that may ask for a device login. */
import type { ReactElement } from "react";
import { RemoteAccessPanel } from "./RemoteAccessPanel.tsx";
import { Card, Steps, type SettingsContext } from "../settings/SettingsParts.tsx";
import { ProgressBar } from "../ui/Loading.tsx";

export function AccessSection({ context }: { readonly context: SettingsContext }): ReactElement {
  return (
    <>
      <PhoneAccess context={context} />
      <AccountsCard context={context} />
    </>
  );
}

export function PhoneAccess({ context }: { readonly context: SettingsContext }): ReactElement {
  const remote = context.status?.remoteAccess ?? null;
  if (remote !== null) return <RemoteAccessPanel initial={remote} />;
  return (
    <Card item="remote-access" title="Use Eva from any device">
      {context.status === null ? (
        <ProgressBar label="Reading the phone access…" />
      ) : (
        <div className="field-hint">Phone access is off on this machine.</div>
      )}
    </Card>
  );
}

/** How a new phone gets in: it shows a code, and an open Eva page, Telegram or the terminal allows it. */
export function DevicesGuide(): ReactElement {
  return (
    <Card title="Allow a new device" description="Each phone or computer asks once. You allow it from here.">
      <Steps>
        <li>Finish the phone access step first, so Eva has an address.</li>
        <li>On the phone, open Eva&apos;s address. The phone shows a short code.</li>
        <li>
          Keep this page open. It asks &quot;A new device wants to get in&quot;. Tap Allow when it shows the same code.
        </li>
        <li>
          You can also tap Allow in your Telegram chat, or run <code>eva devices allow</code> with the code on
          Eva&apos;s computer.
        </li>
      </Steps>
    </Card>
  );
}

function AccountsCard({ context }: { readonly context: SettingsContext }): ReactElement {
  const identities = context.settings.config.remoteAccess.allowedTailscaleIdentities;
  return (
    <Card
      item="accounts"
      title="Allowed Tailscale accounts"
      description="The accounts that may ask for a device login."
    >
      <div>
        {identities.length === 0 ? "Only the Tailscale account that owns this machine." : identities.join(", ")}
      </div>
      <div className="field-hint">
        This is a security setting, so it changes only on the machine. Run this there, with every account that may ask:
      </div>
      <code className="code-block">
        eva settings set remoteAccess.allowedTailscaleIdentities &apos;[&quot;you@example.com&quot;]&apos;
      </code>
    </Card>
  );
}
