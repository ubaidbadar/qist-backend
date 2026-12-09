import { v2 as cloudinary } from 'cloudinary';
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
  const options = { api_key: key, api_secret: secret, signature_algorithm: 'sha256' };
  const { signature, api_key } = cloudinary.utils.sign_request(params, options);
  return { ...params, signature, api_key };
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
  const url = cloudinary.url(key, {
    cloud_name: cloud, api_secret: secret, secure: true, sign_url: true,
    resource_type: 'raw', type: 'authenticated', long_url_signature: true,
  });
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
  if (!response.ok || !response.body) throw new Error('Private upload could not be read');
  return response.body;
}
export async function cloudRemove(key: string, resource = 'raw') {
  const body = new URLSearchParams(signed({ public_id: key, timestamp: String(Math.floor(Date.now()/1000)), type: 'authenticated', invalidate: 'true' }));
  const response = await fetch(endpoint(resource, 'destroy'), { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  const result: unknown = response.ok ? await response.json() : null;
  if (!result || typeof result !== 'object' || !('result' in result) || (result.result !== 'ok' && result.result !== 'not found'))
    throw new Error('Private file removal failed');
}
