// Addresses other devices at home can use to open the app

import { hostname, networkInterfaces } from 'node:os';

const VIRTUAL_ADAPTER = /vethernet|wsl|docker|virtualbox|vmware|hyper-v|^br-|^veth|^virbr|loopback/i;

function rank({ name, address }) {
  const home = address.startsWith('192.168.') ? 0 : address.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(address) ? 2 : 3;
  return home + (VIRTUAL_ADAPTER.test(name) ? 10 : 0);
}

/** Home-network URLs, most likely one first */
export function homeUrls(port, interfaces = networkInterfaces()) {
  return Object.entries(interfaces)
    .flatMap(([name, entries]) => (entries ?? []).map((entry) => ({ name, ...entry })))
    .filter((entry) => entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.'))
    .sort((a, b) => rank(a) - rank(b))
    .map((entry) => `http://${entry.address}:${port}`);
}

const HOST_NAME = hostname().toLowerCase().replace(/\.local$/, '');

/**
 * True when a request was addressed to this machine by IP, as localhost, or by
 * its own name. A web page on some other domain that has been pointed at this
 * machine (DNS rebinding) fails this, so it can't use the API.
 */
export function isHomeHost(hostHeader) {
  const host = String(hostHeader ?? '').toLowerCase().replace(/:\d+$/, '');
  return (
    host === 'localhost' ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    /^\[[0-9a-f:.]+\]$/.test(host) ||
    host === HOST_NAME ||
    host.endsWith('.local') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.lan')
  );
}
