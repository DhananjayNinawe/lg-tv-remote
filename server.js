// LG TV web remote: serves the page and relays button presses to the TV over the local network.
import http from 'node:http';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import LGTV from 'lgtv2';

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, 'public');
const configFile = process.env.REMOTE_CONFIG || path.join(root, 'config.json');
const PORT = Number(process.env.PORT) || 8080;

const INPUT_SOCKET = 'ssap://com.webos.service.networkinput/getPointerInputSocket';
const BUTTONS = new Set([
  'UP', 'DOWN', 'LEFT', 'RIGHT', 'ENTER', 'BACK', 'EXIT', 'HOME', 'MENU', 'INFO',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  'RED', 'GREEN', 'YELLOW', 'BLUE', 'PLAY', 'PAUSE', 'STOP', 'REWIND', 'FASTFORWARD',
  'VOLUMEUP', 'VOLUMEDOWN', 'MUTE', 'CHANNELUP', 'CHANNELDOWN',
]);

let tv = null;
let host = '';
const state = { host: '', status: 'idle', message: '', volume: null, muted: false };
const listeners = new Set();

function update(patch) {
  Object.assign(state, patch);
  const data = `data: ${JSON.stringify(state)}\n\n`;
  for (const res of listeners) res.write(data);
}

const isLocalIp = (ip) =>
  /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.)/.test(ip) &&
  ip.split('.').length === 4 &&
  ip.split('.').every((n) => /^\d{1,3}$/.test(n) && Number(n) <= 255);

async function connect(ip) {
  if (tv) {
    tv.removeAllListeners();
    tv.on('error', () => {});
    tv.disconnect();
  }
  host = ip;
  update({ host: ip, status: 'connecting', message: 'Looking for the TV…', volume: null, muted: false });

  tv = new LGTV({ host: ip, reconnect: 4000 });
  tv.on('prompt', () => update({ status: 'pairing', message: 'Accept the request on your TV screen.' }));
  tv.on('connect', () => {
    update({ status: 'connected', message: '' });
    tv.subscribe('ssap://audio/getVolume', (err, res) => {
      if (!err && res) update({ volume: res.volume ?? null, muted: Boolean(res.muted) });
    });
  });
  tv.on('close', () => update({ status: 'offline', message: 'TV is off or unreachable. Retrying…' }));
  tv.on('error', (err) => {
    const declined = /403|cancel|denied/i.test(err.message);
    console.error('TV:', err.message);
    update({
      status: declined ? 'declined' : 'offline',
      message: declined ? 'The TV declined the request. Press Connect to try again.' : 'Cannot reach the TV. Retrying…',
    });
  });
}

async function press(name) {
  const socket = await tv.getSocket(INPUT_SOCKET);
  socket.send('button', { name });
}

async function wake() {
  if (!tv?.mac) throw new Error('No MAC address yet. Connect to the TV once while it is on.');
  const subnet = host.replace(/\d+$/, '255');
  await Promise.all([tv.wake(), tv.wake(undefined, { address: subnet })]);
}

const clamp = (n) => Math.max(-500, Math.min(500, Math.round(Number(n) || 0)));

async function command({ action, value, dx, dy }) {
  if (!tv) throw new Error('Choose a TV first.');

  if (action === 'power') {
    if (!tv.connected) return wake();
    const power = await tv.getPowerState().catch(() => null);
    if (power && ['off', 'standby'].includes(power.state)) return wake();
    return tv.request('ssap://system/turnOff');
  }
  if (!tv.connected) throw new Error('The TV is not connected.');

  switch (action) {
    case 'button':
      if (!BUTTONS.has(value)) throw new Error('Unknown button.');
      return press(value);
    case 'move':
    case 'scroll': {
      const socket = await tv.getSocket(INPUT_SOCKET);
      return socket.send(action, { dx: clamp(dx), dy: clamp(dy), ...(action === 'move' && { down: 0 }) });
    }
    case 'click':
      return (await tv.getSocket(INPUT_SOCKET)).send('click');
    case 'text':
      return tv.request('ssap://com.webos.service.ime/insertText', { text: String(value).slice(0, 500), replace: 0 });
    case 'deleteChar':
      return tv.request('ssap://com.webos.service.ime/deleteCharacters', { count: 1 });
    case 'enterText':
      return tv.request('ssap://com.webos.service.ime/sendEnterKey');
    case 'launch':
      return tv.request('ssap://system.launcher/launch', { id: String(value) });
    case 'input':
      return tv.request('ssap://tv/switchInput', { inputId: String(value) });
    default:
      throw new Error('Unknown action.');
  }
}

async function library() {
  if (!tv?.connected) return { apps: [], inputs: [] };
  const [apps, inputs] = await Promise.all([
    tv.request('ssap://com.webos.applicationManager/listLaunchPoints').catch(() => ({})),
    tv.request('ssap://tv/getExternalInputList').catch(() => ({})),
  ]);
  return {
    apps: (apps.launchPoints || []).map((a) => ({ id: a.id, title: a.title })),
    inputs: (inputs.devices || []).map((d) => ({ id: d.id, title: d.label || d.id })),
  };
}

// Find webOS TVs on every network adapter using SSDP.
function discover(timeout = 3000) {
  const found = new Set();
  const addresses = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
  const query = Buffer.from(
    'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\n' +
      'ST: urn:lge-com:service:webos-second-screen:1\r\n\r\n',
  );
  const sockets = addresses.map((address) => {
    const socket = dgram.createSocket('udp4');
    socket.on('error', () => {});
    socket.on('message', (msg, from) => {
      if (/webos|lge/i.test(msg.toString())) found.add(from.address);
    });
    socket.bind(0, address, () => socket.send(query, 1900, '239.255.255.250', () => {}));
    return socket;
  });
  return new Promise((resolve) =>
    setTimeout(() => {
      sockets.forEach((s) => s.close());
      resolve([...found]);
    }, timeout),
  );
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 10_000) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch {
        reject(new Error('Bad request.'));
      }
    });
    req.on('error', reject);
  });
}

const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

const server = http.createServer(async (req, res) => {
  // Only answer requests addressed to this machine by IP or name, so other websites cannot reach the TV.
  const hostname = (req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  const allowed = ['localhost', os.hostname().toLowerCase(), `${os.hostname().toLowerCase()}.local`];
  if (!allowed.includes(hostname) && !isLocalIp(hostname)) return json(res, 403, { error: 'Forbidden' });

  const { pathname } = new URL(req.url, 'http://local');
  try {
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.write(`data: ${JSON.stringify(state)}\n\n`);
      listeners.add(res);
      req.on('close', () => listeners.delete(res));
      return;
    }
    if (req.method === 'GET' && pathname === '/api/library') return json(res, 200, await library());

    if (req.method === 'POST') {
      const sameOrigin = !req.headers.origin || req.headers.origin === `http://${req.headers.host}`;
      if (!sameOrigin || !req.headers['content-type']?.startsWith('application/json')) {
        return json(res, 403, { error: 'Forbidden' });
      }
      const body = await readBody(req);
      if (pathname === '/api/discover') return json(res, 200, { tvs: await discover() });
      if (pathname === '/api/connect') {
        const ip = String(body.host || '').trim();
        if (!isLocalIp(ip)) return json(res, 400, { error: 'Enter the TV’s local IP address, like 192.168.1.20.' });
        await connect(ip);
        fs.writeFileSync(configFile, JSON.stringify({ host: ip }));
        return json(res, 200, { ok: true });
      }
      if (pathname === '/api/command') {
        await command(body);
        return json(res, 200, { ok: true });
      }
    }

    if (req.method === 'GET') {
      const file = path.join(publicDir, pathname === '/' ? 'index.html' : pathname);
      if (file.startsWith(publicDir + path.sep) && TYPES[path.extname(file)] && fs.existsSync(file)) {
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] });
        return fs.createReadStream(file).pipe(res);
      }
    }
    json(res, 404, { error: 'Not found' });
  } catch (err) {
    json(res, 500, { error: err.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\nLG TV Remote is running. Open one of these addresses:\n');
  console.log(`  This computer:  http://localhost:${PORT}`);
  for (const i of Object.values(os.networkInterfaces()).flat()) {
    if (i.family === 'IPv4' && !i.internal) console.log(`  Phone (Wi-Fi):  http://${i.address}:${PORT}`);
  }
  console.log('');
});

try {
  const saved = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  if (isLocalIp(saved.host)) connect(saved.host);
} catch {
  // first run: the page asks for the TV
}
