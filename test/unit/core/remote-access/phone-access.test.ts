import { describe, expect, test } from "bun:test";
import { PhoneAccess } from "../../../../src/core/remote-access/phone-access.ts";
import type {
  RemoteAccess,
  RemoteAccessControl,
  RemoteAccessStep,
} from "../../../../src/core/remote-access/remote-access.ts";

const access = (step: RemoteAccessStep, problem: string | null): RemoteAccess => ({ url: null, step, problem });

function make(install: () => Promise<RemoteAccess>): { phone: PhoneAccess; logs: string[] } {
  const logs: string[] = [];
  const control: RemoteAccessControl = {
    current: () => access("install", null),
    refresh: () => Promise.reject(new Error("not used")),
    install,
    signIn: () => Promise.resolve(access("sign_in", null)),
  };
  const phone = new PhoneAccess({
    control,
    logger: { log: (level, message, details) => logs.push(`${level} ${message} ${JSON.stringify(details)}`) },
  });
  return { phone, logs };
}

describe("PhoneAccess", () => {
  test("is null everywhere when phone access is off", async () => {
    const phone = new PhoneAccess({ control: null });
    expect(phone.current()).toBeNull();
    expect(phone.install()).toBeNull();
    expect(await phone.signIn()).toBeNull();
  });

  test("an install answers at once, and logs only a failure of the install itself", async () => {
    const failed = make(() => Promise.resolve(access("install", "no disk")));
    expect(failed.phone.install()?.step).toBe("install");
    const later = make(() => Promise.resolve(access("sign_in", "not signed in")));
    later.phone.install();
    const thrown = make(() => Promise.reject(new Error("broken")));
    thrown.phone.install();
    await Bun.sleep(1);
    expect(failed.logs).toEqual(['warn Tailscale install failed. {"problem":"no disk"}']);
    expect(later.logs).toEqual([]);
    expect(thrown.logs).toEqual(['error Tailscale install failed. {"reason":"broken"}']);
  });

  test("asks Tailscale for a sign-in link", async () => {
    expect((await make(() => Promise.reject(new Error("not used"))).phone.signIn())?.step).toBe("sign_in");
  });
});
