const $ = (selector) => document.querySelector(selector);
let tvState = { status: 'idle' };
let forceSetup = false;

async function post(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

let flashTimer;
function flash(text) {
  $('#message').textContent = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => ($('#message').textContent = tvState.message || ''), 3500);
}

const send = (action, extra) => post('/api/command', { action, ...extra }).catch((err) => flash(err.message));

// ---- connection status ----
function render(state) {
  const wasConnected = tvState.status === 'connected';
  tvState = state;
  document.body.dataset.status = state.status;
  const labels = {
    idle: 'Choose TV',
    connecting: 'Connecting…',
    pairing: 'Check your TV',
    connected: 'Connected',
    offline: 'TV offline',
    declined: 'Declined',
  };
  $('#status').textContent = labels[state.status];
  $('#message').textContent = state.message;
  $('#setup').hidden = !(forceSetup || state.status === 'idle');
  $('#volume').textContent = state.volume ?? '';
  $('#mute').classList.toggle('on', state.muted);
  if (!$('#ip').value && state.host) $('#ip').value = state.host;
  if (!wasConnected && state.status === 'connected') loadLibrary();
}

const events = new EventSource('/api/events');
events.onmessage = (event) => render(JSON.parse(event.data));
events.onerror = () => {
  document.body.dataset.status = 'offline';
  $('#status').textContent = 'Server stopped';
};

// ---- setup ----
$('#settings').onclick = () => {
  forceSetup = !forceSetup;
  $('#setup').hidden = !(forceSetup || tvState.status === 'idle');
};

async function connect(host) {
  try {
    forceSetup = false;
    await post('/api/connect', { host });
  } catch (err) {
    forceSetup = true;
    flash(err.message);
  }
}

$('#connect').onsubmit = (event) => {
  event.preventDefault();
  connect($('#ip').value.trim());
};

$('#scan').onclick = async () => {
  const button = $('#scan');
  button.disabled = true;
  button.textContent = 'Searching…';
  try {
    const { tvs } = await post('/api/discover');
    $('#found').replaceChildren(
      ...tvs.map((ip) => {
        const item = document.createElement('button');
        item.textContent = `LG TV at ${ip}`;
        item.onclick = () => connect(ip);
        return item;
      }),
    );
    if (!tvs.length) flash('No TV found. Enter the IP address below.');
  } catch (err) {
    flash(err.message);
  }
  button.disabled = false;
  button.textContent = 'Search for TVs';
};

// ---- buttons ----
let repeatTimer;
const stopRepeat = () => clearTimeout(repeatTimer);

function fire(button) {
  navigator.vibrate?.(15);
  const { button: name, action } = button.dataset;
  if (name) send('button', { value: name });
  else send(action);
}

for (const button of document.querySelectorAll('[data-button], [data-action]')) {
  if (!button.hasAttribute('data-repeat')) {
    button.addEventListener('click', () => fire(button));
    continue;
  }
  // Hold to repeat.
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    stopRepeat();
    fire(button);
    const again = (delay) => (repeatTimer = setTimeout(() => (fire(button), again(140)), delay));
    again(450);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) button.addEventListener(type, stopRepeat);
  // Keyboard activation produces a click with no pointer (detail 0).
  button.addEventListener('click', (event) => event.detail === 0 && fire(button));
  button.addEventListener('contextmenu', (event) => event.preventDefault());
}
window.addEventListener('blur', stopRepeat);

const keys = {
  ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT',
  Enter: 'ENTER', Backspace: 'BACK', Escape: 'EXIT', Home: 'HOME',
  '+': 'VOLUMEUP', '-': 'VOLUMEDOWN', m: 'MUTE',
};
document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.target.tagName === 'INPUT') return;
  if (event.target.tagName === 'BUTTON' && event.key === 'Enter') return;
  const name = keys[event.key] || (/^\d$/.test(event.key) && event.key);
  if (!name) return;
  event.preventDefault();
  send('button', { value: name });
});

// ---- tabs, apps and inputs ----
for (const tab of document.querySelectorAll('[data-tab]')) {
  tab.onclick = () => {
    for (const other of document.querySelectorAll('[data-tab]')) other.setAttribute('aria-selected', other === tab);
    for (const panel of document.querySelectorAll('.tab')) panel.hidden = panel.id !== `tab-${tab.dataset.tab}`;
    if (tab.dataset.tab === 'apps') loadLibrary();
  };
}

function fill(element, items, action) {
  if (!items.length) {
    const empty = document.createElement('p');
    empty.textContent = 'Connect to the TV to see this list.';
    return element.replaceChildren(empty);
  }
  element.replaceChildren(
    ...items.map((item) => {
      const button = document.createElement('button');
      button.textContent = item.title;
      button.onclick = () => send(action, { value: item.id });
      return button;
    }),
  );
}

async function loadLibrary() {
  try {
    const { apps, inputs } = await (await fetch('/api/library')).json();
    fill($('#apps'), apps, 'launch');
    fill($('#inputs'), inputs, 'input');
  } catch (err) {
    flash(err.message);
  }
}

// ---- touchpad ----
const pad = $('#pad');
const fingers = new Map();
let travelled = 0;
let pending = { dx: 0, dy: 0 };
let scrolling = false;
let moveTimer;

pad.addEventListener('pointerdown', (event) => {
  pad.setPointerCapture(event.pointerId);
  if (!fingers.size) {
    travelled = 0;
    scrolling = false;
  }
  fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (fingers.size > 1) scrolling = true;
});

pad.addEventListener('pointermove', (event) => {
  const last = fingers.get(event.pointerId);
  if (!last) return;
  const dx = event.clientX - last.x;
  const dy = event.clientY - last.y;
  fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  travelled += Math.abs(dx) + Math.abs(dy);
  pending.dx += dx;
  pending.dy += dy;
  // Batch movement so the TV is not flooded with requests.
  moveTimer ??= setTimeout(() => {
    const scale = scrolling ? 0.5 : 2;
    send(scrolling ? 'scroll' : 'move', { dx: pending.dx * scale, dy: pending.dy * scale });
    pending = { dx: 0, dy: 0 };
    moveTimer = undefined;
  }, 50);
});

pad.addEventListener('pointerup', (event) => {
  fingers.delete(event.pointerId);
  if (!fingers.size && !scrolling && travelled < 8) send('click');
});
pad.addEventListener('pointercancel', (event) => fingers.delete(event.pointerId));

$('#typing').onsubmit = async (event) => {
  event.preventDefault();
  const value = $('#text').value;
  if (!value) return;
  await send('text', { value });
  $('#text').value = '';
};
