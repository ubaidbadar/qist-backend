import { createHash } from 'node:crypto';
import { env } from '../config/env';

function credentials() {
  if (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET)
    return { cloud: env.CLOUDINARY_CLOUD_NAME, key: env.CLOUDINARY_API_KEY, secret: env.CLOUDINARY_API_SECRET };
  if (env.CLOUDINARY_URL) {
    const url = new URL(env.CLOUDINARY_URL);
    if (url.protocol === 'cloudinary:' && url.hostname && url.username && url.password)
      return { cloud: url.hostname, key: decodeURIComponent(url.username), secret: decodeURIComponent(url.password) };
  }
}
export const cloudinaryReady = () => Boolean(credentials());
export const cloudKey = (key: string) => 'qist-documents/' + key;
export const isCloudKey = (key: string) => key.startsWith('qist-documents/');
export const incomingKey = (id: string) => cloudKey('incoming/' + id);

function account() {
  const config = credentials();
  if (!config) throw new Error('Private Cloudinary storage is unavailable');
  return config;
}
function signed(params: Record<string, string>) {
  const { key, secret } = account();
  const ordered = Object.keys(params).sort().map(k => k + '=' + params[k]).join('&');
  return { ...params, api_key: key, signature: createHash('sha256').update(ordered + secret).digest('hex') };
}
function endpoint(resource: string, action: string) {
  return 'https://api.cloudinary.com/v1_1/' + encodeURIComponent(account().cloud) + '/' + resource + '/' + action;
}
export function uploadTicket(key: string, date: Date) {
  return { url: endpoint('raw', 'upload'), fields: signed({
    public_id: key, timestamp: String(Math.floor(date.getTime() / 1000)), type: 'authenticated', overwrite: 'false',
  }) };
}
export async function cloudWrite(key: string, file: Blob) {
  const ticket = uploadTicket(key, new Date());
  const body = new FormData();
  for (const [field, value] of Object.entries(ticket.fields)) body.append(field, value);
  body.append('file', file, 'document');
  const result = await fetch(ticket.url, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(60_000) });
  if (!result.ok) throw new Error('Private file storage unavailable');
}
export async function cloudStream(key: string) {
  const { cloud, secret } = account();
  // The default short delivery signature uses SHA-1; upload requests above use SHA-256.
  const sig = createHash('sha1').update(key + secret).digest('base64url').slice(0, 8);
  const url = 'https://res.cloudinary.com/' + encodeURIComponent(cloud) + '/raw/authenticated/s--' + sig + '--/' + key.split('/').map(encodeURIComponent).join('/');
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
  if (!response.ok || !response.body) throw new Error('Private upload could not be read');
  return response.body;
}
export async function cloudRemove(key: string, resource = 'raw') {
  const body = new URLSearchParams(signed({ public_id: key, timestamp: String(Math.floor(Date.now()/1000)), type: 'authenticated', invalidate: 'true' }));
  const response = await fetch(endpoint(resource, 'destroy'), { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (!response.ok || !['ok', 'not found'].includes((await response.json()).result)) throw new Error('Private file removal failed');
}
