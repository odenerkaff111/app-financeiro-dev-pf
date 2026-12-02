// The device cookie and PIN release a random key from the server. A copied ciphertext
// cannot be used to test any of the one million PINs offline.
const record = 'kyra:device:session:v1';
const emailKey = 'kyra:device:email';
const memory = new Map<string, string>();
let key: CryptoKey | null = null;
let generation = 0;
export const tabKey =
  'kyra-auth-' +
  (typeof window === 'undefined' ? 'server' : crypto.randomUUID());
const sessionKey = (name: string) => name === tabKey;
const bytes = (encoded: string) =>
  Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
const base64 = (array: ArrayBuffer | Uint8Array) =>
  btoa(
    Array.from(new Uint8Array(array as ArrayBuffer), (b) =>
      String.fromCharCode(b),
    ).join(''),
  );
export const hasVault = () =>
  typeof window !== 'undefined' && localStorage.getItem(record) !== null;
export const rememberedEmail = () => localStorage.getItem(emailKey) || '';
export const isVaultOpen = () => key !== null;
export function clearMemory() {
  key = null;
  generation++;
  memory.clear();
}
export function discardVault() {
  clearMemory();
  localStorage.removeItem(record);
}
export function removeLegacySession(url: string) {
  const old = 'sb-' + new URL(url).hostname.split('.')[0] + '-auth-token';
  localStorage.removeItem(old);
  localStorage.removeItem(old + '-user');
}
export async function deviceAction(
  action: 'enroll' | 'open' | 'forget',
  pin?: string,
  token?: string,
) {
  const response = await fetch('/api/device-pin', {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: JSON.stringify({ action, pin }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Desbloqueio indisponível.');
  if (action !== 'forget') {
    const raw = Uint8Array.from((data.key as string).match(/../g)!, (x) =>
      parseInt(x, 16),
    );
    key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ]);
    raw.fill(0);
    generation++;
  }
}
export const vaultStorage = {
  async getItem(name: string) {
    if (!sessionKey(name)) return memory.get(name) ?? null;
    if (!key) return memory.get(name) ?? null;
    const sealed = localStorage.getItem(record);
    if (!sealed) return memory.get(name) ?? null;
    const data = JSON.parse(sealed);
    const clear = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes(data.iv) },
      key,
      bytes(data.cipher),
    );
    return new TextDecoder().decode(clear);
  },
  async setItem(name: string, value: string) {
    if (!sessionKey(name) || !key) {
      memory.set(name, value);
      return;
    }
    const sequence = generation,
      iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(value),
    );
    if (sequence !== generation) return;
    localStorage.setItem(
      record,
      JSON.stringify({ iv: base64(iv), cipher: base64(cipher) }),
    );
    memory.delete(name);
  },
  async removeItem(name: string) {
    memory.delete(name);
    if (sessionKey(name) && key) discardVault();
  },
};
export async function sealSession(email: string, session: string) {
  await vaultStorage.setItem(tabKey, session);
  localStorage.setItem(emailKey, email);
}
