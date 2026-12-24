// Downloads recipe web pages for "Import from URL". Browsers refuse to do this
// themselves (cross-origin), so the server fetches the page and hands it over.
//
// The address comes from whoever is using the app, so it must not become a way
// to reach the router's admin page or other devices at home: only public
// addresses are allowed, checked on the address actually connected to.

import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15_000;

const PRIVATE = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
]) {
  PRIVATE.addSubnet(network, bits, 'ipv4');
}
for (const [network, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
]) {
  PRIVATE.addSubnet(network, bits, 'ipv6');
}

export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 0) return false;
  // IPv4 written as IPv6 (::ffff:192.168.0.1) follows the IPv4 rules
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPublicAddress(mapped[1]);
  if (/^::ffff:/i.test(address)) return false;
  return !PRIVATE.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

export class RecipePageError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

/** dns.lookup that refuses private addresses, used for the connection itself */
function publicLookup(hostname, options, callback) {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    const allowed = addresses.filter(({ address }) => isPublicAddress(address));
    if (allowed.length === 0) {
      return callback(new RecipePageError('That address is on your home network, not a public website.', 400));
    }
    return options.all ? callback(null, allowed) : callback(null, allowed[0].address, allowed[0].family);
  });
}

function parsePublicUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new RecipePageError('Enter a full web address starting with https://', 400);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new RecipePageError('Enter a full web address starting with https://', 400);
  }
  // Literal IPs never go through lookup, so check them here
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) {
    throw new RecipePageError('That address is on your home network, not a public website.', 400);
  }
  return url;
}

function request(url, signal, lookup) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const req = client.get(url, {
      lookup,
      signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; RecipeImporter/1.0)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'Accept-Language': 'en',
        'Accept-Encoding': 'gzip, deflate, br',
      },
    }, resolve);
    req.on('error', reject);
  });
}

async function readBody(response) {
  const encoding = response.headers['content-encoding'];
  const decoder =
    encoding === 'gzip' ? createGunzip() : encoding === 'br' ? createBrotliDecompress() : encoding === 'deflate' ? createInflate() : null;
  const stream = decoder ? response.on('error', (error) => decoder.destroy(error)).pipe(decoder) : response;
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > MAX_BYTES) {
      response.destroy();
      throw new RecipePageError('That page is too large to import.');
    }
    chunks.push(chunk);
  }
  const charset = /charset=["']?([\w-]+)/i.exec(response.headers['content-type'] ?? '')?.[1] ?? 'utf-8';
  const body = Buffer.concat(chunks);
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return body.toString('utf8'); // Unknown charset label
  }
}

/** @returns {Promise<{ url: string, html: string }>} the page after redirects */
export async function fetchRecipePage(address, { lookup = publicLookup } = {}) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = parsePublicUrl(address);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await request(url, signal, lookup);
      const { statusCode, headers } = response;
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        response.resume();
        url = parsePublicUrl(new URL(headers.location, url).href);
        continue;
      }
      if (statusCode !== 200) {
        response.resume();
        throw new RecipePageError(
          statusCode === 401 || statusCode === 403 || statusCode === 429
            ? 'That website refuses automatic downloads.'
            : `That website answered with an error (HTTP ${statusCode}).`
        );
      }
      if (!/html|text\/plain/i.test(headers['content-type'] ?? 'text/html')) {
        response.destroy();
        throw new RecipePageError('That address is a file, not a web page.');
      }
      return { url: url.href, html: await readBody(response) };
    }
  } catch (error) {
    if (error instanceof RecipePageError) throw error;
    if (signal.aborted) throw new RecipePageError('That website took too long to answer.', 504);
    if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') {
      throw new RecipePageError("Couldn't find that website. Check the address and your internet connection.");
    }
    throw new RecipePageError(`Couldn't download that page (${error.code ?? error.message}).`);
  }
  throw new RecipePageError('That page redirects too many times.');
}
