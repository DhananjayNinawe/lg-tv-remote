// Demo mode for the hosted copy, which cannot reach a TV: simulates the server in the browser.
(() => {
  if (!location.hostname.endsWith('.vercel.app') && !location.search.includes('demo')) return;

  const state = { host: '192.168.1.20', status: 'connected', message: '', volume: 12, muted: false };
  let events;
  const push = () => events.onmessage({ data: JSON.stringify(state) });

  window.EventSource = class {
    constructor() {
      events = this;
      setTimeout(push);
    }
  };

  window.fetch = async (url, options = {}) => {
    const body = JSON.parse(options.body || '{}');
    let data = { ok: true };
    if (url === '/api/library') {
      data = {
        apps: ['Netflix', 'YouTube', 'Prime Video', 'Live TV'].map((title) => ({ id: title, title })),
        inputs: ['HDMI 1', 'HDMI 2'].map((title) => ({ id: title, title })),
      };
    } else if (url === '/api/discover') {
      data = { tvs: [state.host] };
    } else if (url === '/api/command') {
      if (body.value === 'VOLUMEUP') state.volume = Math.min(100, state.volume + 1);
      if (body.value === 'VOLUMEDOWN') state.volume = Math.max(0, state.volume - 1);
      if (body.value === 'MUTE') state.muted = !state.muted;
      push();
    }
    return { ok: true, json: async () => data };
  };

  document.getElementById('demo').hidden = false;
})();
