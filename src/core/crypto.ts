import { base64ToBytes, bytesToBase64, bytesToHex } from './util';

let defaultIterations = 120000;

export function setHashIterations(n: number): void {
  defaultIterations = n;
}

export function getHashIterations(): number {
  return defaultIterations;
}

const enc = new TextEncoder();

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export async function hashPassword(password: string, saltB64?: string, iterations = defaultIterations): Promise<{ hash: string; salt: string; iterations: number }> {
  const salt = saltB64 ? base64ToBytes(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: toBuffer(salt), iterations }, key, 256);
  return { hash: bytesToBase64(new Uint8Array(bits)), salt: bytesToBase64(salt), iterations };
}

export async function verifyPassword(password: string, hash: string, salt: string, iterations: number): Promise<boolean> {
  const res = await hashPassword(password, salt, iterations);
  if (res.hash.length !== hash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) diff |= res.hash.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}

export async function hmacHex(keyHex: string, message: string, length = 12): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(keyHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return bytesToHex(new Uint8Array(sig)).slice(0, length);
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return bytesToHex(new Uint8Array(d));
}

async function deriveAesKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: toBuffer(salt), iterations: 100000 },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptText(plain: string, password: string): Promise<{ salt: string; iv: string; data: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toBuffer(iv) }, key, enc.encode(plain));
  return { salt: bytesToBase64(salt), iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(data)) };
}

export async function decryptText(payload: { salt: string; iv: string; data: string }, password: string): Promise<string> {
  const key = await deriveAesKey(password, base64ToBytes(payload.salt));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toBuffer(base64ToBytes(payload.iv)) }, key, toBuffer(base64ToBytes(payload.data)));
  return new TextDecoder().decode(plain);
}
