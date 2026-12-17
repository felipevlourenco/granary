declare const userIdBrand: unique symbol;
export type UserId = string & { readonly [userIdBrand]: true };

// Only the guarded desktop listener can dispatch a request to Next. Ownership is
// attached to the active local profile, independently of renderer inputs.
function activeProfile() {
  const profile = globalThis.granaryLocalProfile;
  if (!profile) throw new Error("The local profile is unavailable");
  return profile;
}

export async function requireUser(): Promise<UserId> {
  return activeProfile().userId;
}

export function undoSigningKey(): string {
  return activeProfile().undoKey;
}

export function getProfileName(): string {
  return activeProfile().name;
}
