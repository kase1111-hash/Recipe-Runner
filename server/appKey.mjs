// Finds the key ChefIQ's Android app uses for signing in to Google Firebase, in
// a copy of that app the user has downloaded. It names the app, it is no
// password, but it belongs to ChefIQ, so it isn't part of Recipe Runner.

import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const KEY = /AIza[\w-]{35}/g;
const KEY_UTF16 = /A\0I\0z\0a\0(?:[\w-]\0){35}/g;
const NO_KEYS_INSIDE = /\.(?:png|webp|jpe?g|gif|mp[34]|ogg|wav|ttf|otf|lottie|json)$/i;

/** The files in a ZIP archive, which is what .apk and .xapk files are */
function* unzip(zip) {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0) throw new Error('This is not an Android app file (.apk or .xapk).');
  let entry = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    const method = zip.readUInt16LE(entry + 10);
    const size = zip.readUInt32LE(entry + 20);
    const nameLength = zip.readUInt16LE(entry + 28);
    const local = zip.readUInt32LE(entry + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    yield {
      name: zip.toString('utf8', entry + 46, entry + 46 + nameLength),
      read: () => (method === 0 ? zip.subarray(start, start + size) : inflateRawSync(zip.subarray(start, start + size))),
    };
    entry += 46 + nameLength + zip.readUInt16LE(entry + 30) + zip.readUInt16LE(entry + 32);
  }
}

function keysInside(zip) {
  const keys = new Set();
  // Firebase's settings are in resources.arsc, so look there first
  const files = [...unzip(zip)].sort((a, b) => Number(b.name === 'resources.arsc') - Number(a.name === 'resources.arsc'));
  for (const file of files) {
    if (NO_KEYS_INSIDE.test(file.name)) continue;
    const data = file.read();
    if (/\.apk$/i.test(file.name)) {
      for (const key of keysInside(data)) keys.add(key);
    } else {
      const text = data.toString('latin1');
      for (const [key] of text.matchAll(KEY)) keys.add(key);
      for (const [key] of text.matchAll(KEY_UTF16)) keys.add(key.replaceAll('\0', ''));
    }
    if (file.name === 'resources.arsc' && keys.size > 0) break;
  }
  return [...keys];
}

/** @param {string} input what the user typed, pasted or dragged in: the key itself, or the app file */
export function findAppKeys(input) {
  // Terminals add quotes to a dragged file, and PowerShell an "&"
  const path = input.trim().replace(/^&\s*/, '').replace(/^(["'])(.*)\1$/, '$2');
  if (/^AIza[\w-]{35}$/.test(path)) return [path];
  return keysInside(readFileSync(path));
}
