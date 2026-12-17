export function getStorage() {
  return globalThis.granaryLocalProfile?.storage ?? null;
}
