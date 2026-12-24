/**
 * Visual-check seed for the mock web shell (`REACTOR_MOCK_RUNNER=1`, with `REACTOR_DIR=/tmp/reactor-mock-seed`, never the real folder).
 * Paste it into the page console (or run it with the browser tool) after the page loads, then click Refresh list.
 * It patches `fetch` in the page only: the board list and the driver view gain queued rows with each reason,
 * a stale WIP notice, an Autopilot row that waits for approval, and the Tori and status-check fields.
 * Nothing is written to the host, so a reload clears it.
 */
(() => {
  if (window.__rxSeed) return;
  window.__rxSeed = true;
  const orig = window.fetch.bind(window);
  const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
  const take = (rows, n) => rows.filter((r) => r.group !== 'pending').slice(n, n + 1)[0];
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    const res = await orig(input, init);
    const path = new URL(url, location.href).pathname;
    if (!res.ok || (init && init.method && init.method !== 'GET')) return res;
    if (path === '/api/queue') {
      const q = await res.clone().json();
      const rows = q.rows.map((r) => ({ ...r }));
      const picks = [
        ['review', { sub: 'review', origin: 'asked', rank: 1, why: 'starts at the next look', nextReason: 'request' }, {}],
        ['review', { sub: 'review', origin: 'auto', rank: 2, why: '3 status updates run at once', nextReason: 'blocker' }, { flags: ['blocker'] }],
        ['update', { sub: 'update', origin: 'auto', rank: 3, why: '3 status updates run at once', nextReason: 'waited', since: hoursAgo(5) }, {}],
        ['update', { sub: 'update', origin: 'auto', rank: 4, why: '3 status updates run at once', nextReason: 'pinned' }, { pinned: true }],
        ['update', { sub: 'update', origin: 'auto', rank: 5, why: '3 status updates run at once', autopilot: true, approved: false }, {}],
        ['checking', { sub: 'checking', origin: 'auto', why: '3 status updates run at once' }, {}],
      ];
      picks.forEach(([, queued, extra], i) => {
        const r = take(rows.filter((x) => x.group !== 'pending'), i + 10);
        if (!r) return;
        r.group = 'pending';
        r.detail = { ...(r.detail || {}), ...extra, queued };
      });
      return new Response(JSON.stringify({ ...q, rows }), { status: 200, headers: res.headers });
    }
    if (path === '/api/driver') {
      const d = await res.clone().json();
      const key = (() => { const r = window.__rxSeedKey; return r || 'acme/app#12'; })();
      d.notices = [
        ...(d.notices || []),
        { id: `wip:${key}`, at: new Date().toISOString(), kind: 'error', text: `${key}: Reactor could not remove its WIP label.`, details: { explain: 'Reactor added the WIP label for a run and could not take it off.' }, action: { label: 'Remove label', path: '/api/driver/wip/remove' } },
      ];
      d.flyout = { ...d.flyout, sweepRun: { ...(d.flyout?.sweepRun || {}), running: false, drainMin: 35 }, quickSlots: { effective: 5, base: 3, ceiling: 12, auto: true, reason: { code: 'backlog', drainMin: 35, periodMin: 15 } } };
      return new Response(JSON.stringify(d), { status: 200, headers: res.headers });
    }
    return res;
  };
})();
