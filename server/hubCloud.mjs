// The ChefIQ cloud, as far as reading a Smart Hub needs it.
//
// The hub sends its probes' readings to ChefIQ over Wi-Fi; there is no way to
// ask it directly. ChefIQ doesn't document this interface and may change it at
// any time. The addresses and messages follow the description in
// https://github.com/wkerzendorf/chefiq-sense-cloud (unofficial, observed from
// the ChefIQ app).
//
//   1. Google Firebase   email + password -> refresh token -> ID token (1 hour)
//   2. ChefIQ            ID token -> list of hubs, and an AWS identity
//   3. AWS Cognito       identity -> temporary AWS keys (1 hour)
//   4. AWS IoT           signed WebSocket address for MQTT (see hub.mjs)

import { createHash, createHmac } from 'node:crypto';

const FIREBASE_SIGN_IN = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword';
const FIREBASE_REFRESH = 'https://securetoken.googleapis.com/v1/token';
const CHEFIQ_AUTH = 'https://auth-api.chefiq.com/v2';
const CHEFIQ_DEVICES = 'https://devices-api.chefiq.com/v1/devices';
const COGNITO = 'https://cognito-identity.us-east-1.amazonaws.com/';
const IOT_HOST = 'iot.chefiq.com';
const REGION = 'us-east-1';
const TIMEOUT_MS = 15_000;

/** Signing in again is the only cure, unlike a network problem */
export class SignInError extends Error {}

async function request(fetch, url, options = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new Error(`Could not reach ${new URL(url).hostname} (${error.cause?.code ?? error.name})`, { cause: error });
  }
  const body = await response.json().catch(() => null);
  if (response.ok) return body ?? {};
  // Never the whole answer: it can contain tokens
  const reason = body?.error?.message ?? body?.error?.status ?? body?.message ?? body?.__type;
  throw Object.assign(new Error(`${new URL(url).hostname} answered ${response.status}${typeof reason === 'string' ? ` (${reason.slice(0, 120)})` : ''}`), {
    status: response.status,
    reason: typeof reason === 'string' ? reason : '',
  });
}

const post = (fetch, url, headers, body) => request(fetch, url, { method: 'POST', headers, body });

/** The password is only sent here, never stored. @returns {Promise<string>} a refresh token */
export async function signIn({ apiKey, email, password }, fetch = globalThis.fetch) {
  const answer = await post(
    fetch,
    `${FIREBASE_SIGN_IN}?key=${encodeURIComponent(apiKey)}`,
    { 'Content-Type': 'application/json' },
    JSON.stringify({ email, password, returnSecureToken: true })
  );
  return answer.refreshToken;
}

async function refresh({ apiKey, refreshToken }, fetch) {
  try {
    const answer = await post(
      fetch,
      `${FIREBASE_REFRESH}?key=${encodeURIComponent(apiKey)}`,
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString()
    );
    return { idToken: answer.id_token, refreshToken: answer.refresh_token ?? refreshToken };
  } catch (error) {
    if (error.status === 400 || error.status === 401 || error.status === 403) throw new SignInError(error.reason || error.message);
    throw error;
  }
}

/** Thermometer hubs, not ChefIQ's cookers and ovens: CQ60-2C-HUB, CQ60-3C-HUB, ... */
const isProbeHub = (device) => /^CQ[56]0\b/i.test(device?.model_number ?? '');

/**
 * Everything needed for a connection to the hub, good for about an hour.
 * @returns {Promise<{ refreshToken: string, hubs: { id: string, model: string, name: string }[], identity: string, url: string }>}
 */
export async function openSession(account, { fetch = globalThis.fetch, now = () => new Date() } = {}) {
  const { idToken, refreshToken } = await refresh(account, fetch);
  const headers = { Authorization: `Bearer ${idToken}` };
  await post(fetch, `${CHEFIQ_AUTH}/signin`, headers);
  const token = await post(fetch, `${CHEFIQ_AUTH}/token`, headers);
  const devices = await request(fetch, CHEFIQ_DEVICES, { headers });
  const answer = await post(
    fetch,
    COGNITO,
    { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSCognitoIdentityService.GetCredentialsForIdentity' },
    JSON.stringify({ IdentityId: token.cognito_id, Logins: { 'cognito-identity.amazonaws.com': token.cognito_token } })
  );
  return {
    refreshToken,
    identity: token.cognito_id,
    hubs: (Array.isArray(devices.data) ? devices.data : [])
      .filter(isProbeHub)
      .map((device) => ({ id: device.device_id, model: device.model_number, name: device.name || device.model_number })),
    url: signedAddress(answer.Credentials, now()),
  };
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
const encode = (text) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** AWS Signature Version 4 in the address. IoT wants the session token added after signing. */
export function signedAddress({ AccessKeyId, SecretKey, SessionToken }, date) {
  const time = date.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const scope = `${time.slice(0, 8)}/${REGION}/iotdevicegateway/aws4_request`;
  const query = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${AccessKeyId}/${scope}`],
    ['X-Amz-Date', time],
    ['X-Amz-Expires', '900'],
    ['X-Amz-SignedHeaders', 'host'],
  ].map(([name, value]) => `${name}=${encode(value)}`).join('&');
  const canonical = `GET\n/mqtt\n${query}\nhost:${IOT_HOST}\n\nhost\n${sha256('')}`;
  const toSign = `AWS4-HMAC-SHA256\n${time}\n${scope}\n${sha256(canonical)}`;
  const key = scope.split('/').reduce(hmac, `AWS4${SecretKey}`);
  const signature = hmac(key, toSign).toString('hex');
  return `wss://${IOT_HOST}/mqtt?${query}&X-Amz-Signature=${signature}&X-Amz-Security-Token=${encode(SessionToken)}`;
}

// ============================================
// Readings
// ============================================

function numberIn(raw, names) {
  for (const name of names) {
    const value = typeof raw[name] === 'string' && raw[name].trim() !== '' ? Number(raw[name]) : raw[name];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

/** °F to °C. Beyond what a probe can measure means "no reading". */
function celsius(fahrenheit) {
  if (fahrenheit === undefined) return null;
  const value = Math.round(((fahrenheit - 32) / 1.8) * 10) / 10;
  return value >= -40 && value <= 600 ? value : null;
}

/** "C9:14:65:CA:07:9A" or "c91465ca079a" as Bluetooth reports it, so both ways of listening mean the same probe */
function probeId(address) {
  const hex = String(address).replace(/[^0-9a-f]/gi, '').toLowerCase();
  return hex.length === 12 ? hex.match(/../g).join(':') : String(address);
}

/**
 * One probe from the hub's state, or null when it makes no sense.
 * @returns {null | { id: string, name: string|null, docked: boolean, battery?: number, takenAt?: number,
 *                    foodC: number|null, ambientC: number|null, tipsC: (number|null)[] }}
 */
export function readHubProbe(raw) {
  if (!raw || typeof raw !== 'object' || !raw.address) return null;
  const food = numberIn(raw, ['internal_temp', 'food_temp']);
  const ambient = numberIn(raw, ['ambient_temp']);
  const tips = [1, 2, 3, 4].map((tip) => numberIn(raw, [`tip${tip}_temp`]));
  if (food === undefined && tips.every((tip) => tip === undefined)) return null;
  const battery = numberIn(raw, ['battery', 'battery_level', 'battery_percent']);
  return {
    id: probeId(raw.address),
    name: Number.isInteger(raw.number) ? `Probe ${raw.number}` : null,
    docked: Object.entries(raw).some(([key, value]) => /^(is_)?(docked|charging)$/i.test(key) && value === true),
    // When the probe measured this, in ms. The hub sends seconds.
    ...(Number.isFinite(raw.time_stamp) ? { takenAt: raw.time_stamp * (raw.time_stamp < 1e11 ? 1000 : 1) } : {}),
    ...(battery !== undefined ? { battery: Math.max(0, Math.min(100, Math.round(battery))) } : {}),
    foodC: celsius(food),
    ambientC: celsius(ambient),
    tipsC: tips.map(celsius),
  };
}
