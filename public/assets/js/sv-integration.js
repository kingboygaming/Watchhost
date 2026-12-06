/* Phase 4 — thin API/WebSocket bridge for the existing SV Health Watch UI. */
(function () {
  'use strict';

  var cfg = {
    apiBase: '',
    wsBase: '',
    timeoutMs: 10000,
    pollIntervalMs: 15000,
    freshMs: 300000
  };

  function resolveBaseUrl(raw) {
    var val = String(raw || '').trim();
    var origin = (typeof window !== 'undefined' && window.location && /^https?:/.test(window.location.origin || ''))
      ? window.location.origin
      : 'http://localhost:3000';
    if (!val) return origin;
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(val) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
      return origin;
    }
    return val.replace(/\/$/, '');
  }

  function parseJwtUser(token) {
    try {
      if (!token) return null;
      var parts = String(token).split('.');
      if (parts.length < 2) return null;
      var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      var json = typeof atob === 'function' ? atob(b64) : '';
      if (!json) return null;
      var obj = JSON.parse(json);
      return {
        id: obj.userId || null,
        email: obj.email || store('sv.email') || '',
        role: obj.role || 'USER',
        name: obj.name || null
      };
    } catch (_) {
      return null;
    }
  }

  function store(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (_) { /* file:// or privacy mode */ }
    return null;
  }

  // Clean up any legacy plaintext password key if present from older versions.
  store('sv.password', null);

  var initialToken = store('sv.token');
  var state = {
    mode: 'demo',
    api: 'loading',
    ws: 'disconnected',
    wsBackoff: 0,
    token: initialToken,
    email: store('sv.email') || '',
    user: parseJwtUser(initialToken),
    error: '',
    authRequired: false,
    devices: [],
    health: [],
    motion: [],
    alerts: [],
    sync: null,
    activeId: '',
    sourceLabel: 'DEMO',
    stale: false,
    lastUpdated: null,
    seen: new Set(),
    snapshot: '',
    sos: {
      activeIds: new Set(),
      knownIds: new Set(),
      audioEnabled: store('sv.sos.audioEnabled') === '1',
      audioUnlocked: false,
      mutedUntil: 0,
      blocked: false,
      acking: new Set(),
      canceling: new Set(),
      terminalStates: new Map(),
      terminalMeta: new Map()
    }
  };

  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];}); }
  function alertIdentity(a){ var id=a&&(a.id||a.alertId||a.eventId); return id?String(id):''; }
  function isSos(a){ return String(a&&(a.alertType||a.type||'')).toUpperCase()==='SOS' || String(a&&a.type||'')==='sos'; }
  var audio={ctx:null,timer:null,muteTimer:null,
    ensure:function(){ if(this.ctx)return this.ctx; var C=window.AudioContext||window.webkitAudioContext; if(!C)return null; this.ctx=new C(); return this.ctx; },
    unlock:async function(){ var ctx=this.ensure(); if(!ctx){state.sos.blocked=true;sosUI.render();return false;} try{ if(ctx.state==='suspended') await ctx.resume(); var o=ctx.createOscillator(),g=ctx.createGain(); g.gain.value=0.0001; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime+0.01); state.sos.audioUnlocked=true; state.sos.audioEnabled=true; state.sos.blocked=false; store('sv.sos.audioEnabled','1'); sosUI.render(); this.maybePlay(); return true; }catch(_){ state.sos.blocked=true; sosUI.render(); return false; } },
    setEnabled:function(on){ state.sos.audioEnabled=!!on; if(on)store('sv.sos.audioEnabled','1'); else store('sv.sos.audioEnabled',null); if(!on){ if(this.muteTimer){clearTimeout(this.muteTimer); this.muteTimer=null;} this.stopLoop(); } sosUI.render(); if(on&&state.sos.audioUnlocked)this.maybePlay(); },
    muteTemp:function(ms){ var duration=ms||60000; if(this.muteTimer){clearTimeout(this.muteTimer); this.muteTimer=null;} state.sos.mutedUntil=Date.now()+duration; this.stopLoop(); var self=this; this.muteTimer=setTimeout(function(){ self.muteTimer=null; self.maybePlay(); },duration); sosUI.render(); },
    playTone:function(){ var ctx=this.ensure(); if(!ctx||ctx.state!=='running')return false; try{ var now=ctx.currentTime; [0,0.35,0.7].forEach(function(off,i){ var o=ctx.createOscillator(),g=ctx.createGain(); o.type='sine'; o.frequency.setValueAtTime(i%2?880:660,now+off); g.gain.setValueAtTime(0.0001,now+off); g.gain.exponentialRampToValueAtTime(0.18,now+off+0.02); g.gain.exponentialRampToValueAtTime(0.0001,now+off+0.28); o.connect(g); g.connect(ctx.destination); o.start(now+off); o.stop(now+off+0.3); }); return true; }catch(_){ return false; } },
    stopLoop:function(){ if(this.timer){clearInterval(this.timer); this.timer=null;} },
    maybePlay:function(){ var has=state.sos.activeIds.size>0; if(!has){this.stopLoop();return;} if(!state.sos.audioEnabled){ if(!state.sos.audioUnlocked)state.sos.blocked=true; sosUI.render(); return; } if(!state.sos.audioUnlocked){ state.sos.blocked=true; sosUI.render(); return; } if(Date.now()<state.sos.mutedUntil)return; if(this.timer)return; this.playTone(); var self=this; this.timer=setInterval(function(){ if(state.sos.activeIds.size===0){self.stopLoop();return;} if(!state.sos.audioEnabled||!state.sos.audioUnlocked){self.stopLoop();return;} if(Date.now()<state.sos.mutedUntil)return; self.playTone(); },5000); }
  };
  var sosUI={ el:null,
    ensure:function(){ if(this.el&&this.el.isConnected)return this.el; var el=document.getElementById('sos-banner'); if(!el){el=document.createElement('div'); el.id='sos-banner'; document.body.insertBefore(el,document.body.firstChild);} el.style.cssText='display:none;position:sticky;top:0;z-index:10000;padding:12px 16px;background:#7f1d1d;color:#fff;font:14px/1.4 system-ui,Segoe UI,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.35)'; el.setAttribute('role','alert'); el.setAttribute('aria-live','assertive'); this.el=el; if(!el._bound){el._bound=true; el.addEventListener('click',function(ev){ var btn=ev.target.closest('[data-sos]'); if(!btn)return; var action=btn.getAttribute('data-sos'); if(action==='enable')audio.unlock(); else if(action==='mute')audio.muteTemp(60000); else if(action==='disable')audio.setEnabled(false); else if(action==='ack')ackCaregiver(btn.getAttribute('data-id')); else if(action==='cancel')cancelSos(btn.getAttribute('data-id')); }); } return el; },
    render:function(){
      var el=this.ensure();
      var ids=Array.from(state.sos.activeIds);
      if(!ids.length){el.style.display='none'; el.textContent=''; audio.stopLoop(); return;}
      var first=null;
      for(var k=0;k<state.alerts.length;k++){ if(ids.indexOf(String(state.alerts[k].id))>=0){first=state.alerts[k]; break;} }
      var blocked=state.sos.audioEnabled&&!state.sos.audioUnlocked;
      var muted=Date.now()<state.sos.mutedUntil;
      var btn='margin-left:8px;padding:6px 10px;border:1px solid rgba(255,255,255,.5);background:rgba(255,255,255,.12);color:#fff;border-radius:6px;cursor:pointer';
      var msg='<strong>SOS EMERGENCY</strong>';
      if(first) msg+=' — '+esc(first.dev||first.deviceId||'')+' — '+esc(new Date(first.ts).toLocaleString())+' — source '+esc(first.source||'')+' — delivery '+esc(first.deliveryState||'')+' — lifecycle '+esc(first.lifecycleState||'OPEN')+' — <strong>UNACKNOWLEDGED</strong>';
      if(ids.length>1) msg+='<div style="margin-top:4px">'+esc(String(ids.length))+' unacknowledged SOS alerts.</div>';
      if(blocked) msg+='<div style="margin-top:4px;color:#fde68a">Audio blocked. Press "Enable alarm sound".</div>';
      if(muted) msg+='<div style="margin-top:4px;color:#fde68a">Alarm temporarily muted.</div>';
      var controls='';
      if(!state.sos.audioEnabled||!state.sos.audioUnlocked) controls+='<button type="button" data-sos="enable" style="'+btn+';background:#fff;color:#7f1d1d;font-weight:600">Enable alarm sound</button>';
      else { controls+='<button type="button" data-sos="mute" style="'+btn+'">Mute 1 min</button>'; controls+='<button type="button" data-sos="disable" style="'+btn+'">Disable sound</button>'; }
      if(first){
        var ownerCanCancel=canCancelAlert(first);
        var caregiverCanAck=canAckAlert(first);
        if(ownerCanCancel){
          controls+='<button type="button" data-sos="cancel" data-id="'+esc(first.id)+'" style="'+btn+';background:#b45309;border-color:#b45309;font-weight:600">Cancel SOS</button>';
          msg+='<div style="margin-top:4px;color:#fde68a">Cancelling withdraws the alert but does NOT confirm the wearer is safe.</div>';
        }
        if(caregiverCanAck) controls+='<button type="button" data-sos="ack" data-id="'+esc(first.id)+'" style="'+btn+';background:#16a34a;border-color:#16a34a;font-weight:600">Acknowledge</button>';
        if(!ownerCanCancel&&!caregiverCanAck) msg+='<div style="margin-top:4px;color:#fde68a">You do not have permission to cancel or acknowledge this SOS. Contact an authorized owner or caregiver.</div>';
      }
      el.style.display='block';
      el.innerHTML='<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between"><div style="flex:1;min-width:260px">'+msg+'</div><div>'+controls+'</div></div>';
    }
  };
  async function ackCaregiver(alertId){
    if (!alertId) return;
    var id = String(alertId);
    if (state.sos.acking.has(id)) return;
    state.sos.acking.add(id);
    var res;
    try {
      // PATCH alias retained for backward compatibility; the response now carries lifecycle fields.
      res = await api.patch('/alerts/' + encodeURIComponent(id) + '/caregiver-ack', {});
    } catch (e) {
      state.error = lifecycleError('Ack', e);
      sosUI.render();
      try { if (typeof render === 'function') render(); } catch (_) {}
      throw e;
    } finally {
      state.sos.acking.delete(id);
    }
    var ackedAt = res && (res.caregiverAcknowledgedAt || (res.data && res.data.caregiverAcknowledgedAt)) || new Date().toISOString();
    var lifecycle = String((res && res.lifecycleState) || 'ACKNOWLEDGED').toUpperCase();
    // Server ack succeeded; local state must reflect receipt (not resolution) even if refresh fails.
    for (var i = 0; i < state.alerts.length; i++) {
      if (String(state.alerts[i].id) !== id) continue;
      state.alerts[i] = Object.assign({}, state.alerts[i], {
        caregiverAcknowledgedAt: ackedAt,
        ack: 1,
        lifecycleState: lifecycle,
        lifecycleUpdatedAt: (res && res.lifecycleUpdatedAt) || ackedAt,
        lifecycleActorUserId: (res && res.lifecycleActorUserId) || state.alerts[i].lifecycleActorUserId || null,
        lifecycleActorRole: (res && res.lifecycleActorRole) || state.alerts[i].lifecycleActorRole || null
      });
    }
    markTerminal({ id: id, lifecycleState: lifecycle, caregiverAcknowledgedAt: ackedAt }, lifecycle);
    sosUI.render();
    audio.maybePlay();
    try { if (typeof render === 'function') render(); } catch (_) {}
    try {
      var refreshed = await refresh({ force: true });
      if (refreshed === false || state.api === 'error' || state.api === 'auth') {
        state.error = 'Acknowledged on server, but refresh failed: ' + (state.error || 'unknown');
        try { if (typeof render === 'function') render(); } catch (_) {}
      }
    } catch (e) {
      state.error = 'Acknowledged on server, but refresh failed: ' + (e && e.message ? e.message : 'unknown');
      try { if (typeof render === 'function') render(); } catch (_) {}
    }
  }

  async function cancelSos(alertId){
    if (!alertId) return;
    var id = String(alertId);
    if (state.sos.canceling.has(id)) return;
    var confirmation = 'Cancel this SOS? Cancelling withdraws the alert and preserves its history, but it does NOT confirm that the wearer is safe. Only cancel if you are the owner and the emergency is false or already handled.';
    if (typeof window.confirm === 'function' && !window.confirm(confirmation)) return;
    state.sos.canceling.add(id);
    var res;
    try {
      res = await api.post('/alerts/' + encodeURIComponent(id) + '/cancel', {});
    } catch (e) {
      state.error = lifecycleError('Cancel', e);
      sosUI.render();
      try { if (typeof render === 'function') render(); } catch (_) {}
      throw e;
    } finally {
      state.sos.canceling.delete(id);
    }
    var lifecycle = String((res && res.lifecycleState) || 'CANCELLED_BY_OWNER').toUpperCase();
    var updatedAt = (res && res.lifecycleUpdatedAt) || new Date().toISOString();
    // Only mutate local state after the server confirms the transition.
    for (var i = 0; i < state.alerts.length; i++) {
      if (String(state.alerts[i].id) !== id) continue;
      state.alerts[i] = Object.assign({}, state.alerts[i], {
        lifecycleState: lifecycle,
        lifecycleUpdatedAt: updatedAt,
        lifecycleActorUserId: (res && res.lifecycleActorUserId) || state.alerts[i].lifecycleActorUserId || null,
        lifecycleActorRole: (res && res.lifecycleActorRole) || state.alerts[i].lifecycleActorRole || null,
        caregiverAcknowledgedAt: (res && res.caregiverAcknowledgedAt) || state.alerts[i].caregiverAcknowledgedAt || null,
        ack: 1
      });
    }
    markTerminal({ id: id, lifecycleState: lifecycle }, lifecycle);
    sosUI.render();
    audio.maybePlay();
    try { if (typeof render === 'function') render(); } catch (_) {}
    try {
      var refreshed = await refresh({ force: true });
      if (refreshed === false || state.api === 'error' || state.api === 'auth') {
        state.error = 'Cancelled on server, but refresh failed: ' + (state.error || 'unknown');
        try { if (typeof render === 'function') render(); } catch (_) {}
      }
    } catch (e) {
      state.error = 'Cancelled on server, but refresh failed: ' + (e && e.message ? e.message : 'unknown');
      try { if (typeof render === 'function') render(); } catch (_) {}
    }
    return res;
  }
  async function fetchUnacknowledgedSos() {
    try {
      var res = await api.get('/alerts/unacknowledged?limit=100');
      var rawItems = Array.isArray(res) ? res : (res && res.items ? res.items : []);
      var items = rawItems.map(sanitizeIncoming);
      var changed = false;
      var returnedIds = new Set();
      items.forEach(function (a) {
        var n = mapAlert(a, a.deviceId || (a.device && a.device.deviceId));
        if (!n || !isSos(n)) return;
        var id = String(n.id);
        returnedIds.add(id);
        state.sos.knownIds.add(id);
        if (isClosedAlert(n)) {
          // Backend now returns only OPEN alerts, but tolerate older/cached responses.
          markTerminal(n, n.lifecycleState);
          if (state.sos.activeIds.delete(id)) changed = true;
          upsertAlert(n);
          changed = true;
          return;
        }
        if (state.sos.terminalStates.has(id)) return; // late OPEN payload cannot resurrect a closed alert
        if (!state.sos.activeIds.has(id)) changed = true;
        state.sos.activeIds.add(id);
        upsertAlert(n);
        changed = true;
      });
      // Reconcile active SOS conservatively: remove only with explicit closure evidence.
      // Do not clear unknown/unreturned ids on partial/limited responses.
      Array.from(state.sos.activeIds).forEach(function (id) {
        if (returnedIds.has(id)) return;
        var idx = findAlertIndex(id);
        var known = idx >= 0 ? state.alerts[idx] : null;
        if (known && isClosedAlert(known)) { state.sos.activeIds.delete(id); changed = true; }
      });
      if (changed) state.alerts.sort(function (a, b) { return new Date(b.ts) - new Date(a.ts); });
      applyState();
      sosUI.render();
      audio.maybePlay();
      try { if (typeof render === 'function') render(); } catch (_) {}
      return rawItems;
    } catch (e) {
      var status = e && e.status;
      if (status === 401) {
        state.api = 'auth';
        state.authRequired = true;
        state.token = null;
        store('sv.token', null);
        state.error = 'Session expired — sign in again';
      } else if (status === 403) {
        state.error = 'Not authorized to load unacknowledged SOS alerts';
      } else {
        state.error = 'SOS recovery failed: ' + (e && e.message ? e.message : 'unknown');
      }
      sosUI.render();
      try { if (typeof render === 'function') render(); } catch (_) {}
      return [];
    }
  }

  var api = {
    async request(path, options) {
      options = options || {};
      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, cfg.timeoutMs);
      var headers = { Accept: 'application/json' };
      if (options.body !== undefined) headers['Content-Type'] = 'application/json';
      if (options.auth !== false && state.token) headers.Authorization = 'Bearer ' + state.token;
      var body = options.body === undefined ? undefined : JSON.stringify(options.body);
      try {
        var response = await fetch(resolveBaseUrl(cfg.apiBase) + path, {
          method: options.method || 'GET',
          headers: headers,
          body: body,
          signal: controller.signal
        });
        var text = await response.text();
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
        if (!response.ok) {
          if (response.status === 401 && state.wsClient) {
            state.wsClient.disconnect();
            state.wsClient = null;
            state.ws = 'disconnected';
          }
          var err = new Error((data && (data.message || data.error)) || ('HTTP ' + response.status));
          err.status = response.status;
          throw err;
        }
        return data;
      } catch (error) {
        if (error.name === 'AbortError') error.message = 'Request timed out';
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
    get(path, options) { return api.request(path, Object.assign({ method: 'GET' }, options || {})); },
    patch(path, body, options) { return api.request(path, Object.assign({ method: 'PATCH', body: body }, options || {})); },
    post(path, body, options) { return api.request(path, Object.assign({ method: 'POST', body: body }, options || {})); },
    login(email, password) {
      return api.request('/auth/login', {
        method: 'POST',
        auth: false,
        body: { email: email, password: password }
      });
    },
    register(email, password, name) {
      var body = { email: email, password: password };
      if (name && String(name).trim()) body.name = String(name).trim();
      return api.request('/auth/register', {
        method: 'POST',
        auth: false,
        body: body
      });
    }
  };

  function parseTime(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = Date.parse(value);
    return isNaN(n) ? null : n;
  }

  function finite(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function labelSource(records) {
    var simulated = records.some(function (r) { return r && r.isSimulated === true; });
    var real = records.some(function (r) { return r && r.isSimulated !== true; });
    if (simulated && real) return 'MIXED SOURCES';
    if (simulated) return 'SIMULATED';
    if (real) return 'SENSOR';
    return state.sourceLabel === 'DEMO' ? 'NO DATA' : state.sourceLabel;
  }

  function activeDevice() {
    return state.devices.find(function (d) { return d.deviceId === state.activeId; }) || null;
  }

  function pushUnique(list, items, keyFn) {
    var seen = new Set(list.map(keyFn));
    items.forEach(function (item) {
      var key = keyFn(item);
      if (!seen.has(key)) { seen.add(key); list.push(item); }
    });
    return list;
  }

  function alertType(value) {
    return ({ SOS: 'sos', FALL: 'fall', LOW_BATTERY: 'batt', DEVICE_ERROR: 'disc' })[value] || 'meas';
  }

  function alertPriority(value) {
    return ({ EMERGENCY: 'high', HIGH: 'high', MEDIUM: 'medium', INFO: 'info' })[value] || 'info';
  }

  var TERMINAL_LIFECYCLE = { ACKNOWLEDGED: 1, CANCELLED_BY_OWNER: 1, RESOLVED: 1 };

  function lifecycleOf(a) { return String(a && (a.lifecycleState || a.lifecycle) || '').toUpperCase(); }

  function isTerminalLifecycle(a) {
    var id = alertIdentity(a);
    return !!TERMINAL_LIFECYCLE[lifecycleOf(a)] || (!!id && state.sos.terminalStates.has(String(id)));
  }

  function isClosedAlert(a) { return !!(a && (a.caregiverAcknowledgedAt || isTerminalLifecycle(a))); }

  function isActiveSos(a) { return isSos(a) && !isClosedAlert(a); }

  function markTerminal(a, fallbackState) {
    var id = alertIdentity(a);
    if (!id) return;
    var st = lifecycleOf(a);
    if (!TERMINAL_LIFECYCLE[st]) st = fallbackState || (a && a.caregiverAcknowledgedAt ? 'ACKNOWLEDGED' : '');
    if (TERMINAL_LIFECYCLE[st]) {
      state.sos.terminalStates.set(String(id), st);
      state.sos.terminalMeta.set(String(id), {
        updatedAt: a && a.lifecycleUpdatedAt || null,
        actorUserId: a && a.lifecycleActorUserId || null,
        actorRole: a && a.lifecycleActorRole || null,
        acknowledgedAt: a && a.caregiverAcknowledgedAt || null
      });
    }
    state.sos.activeIds.delete(String(id));
  }

  // A late WS/polling response must not replace a server-confirmed terminal state.
  function sanitizeIncoming(a) {
    var id = alertIdentity(a);
    var closedState = id ? state.sos.terminalStates.get(String(id)) : '';
    if (closedState && !TERMINAL_LIFECYCLE[lifecycleOf(a)]) {
      var out = Object.assign({}, a, { lifecycleState: closedState });
      var meta = state.sos.terminalMeta.get(String(id));
      if (meta) {
        out.lifecycleUpdatedAt = out.lifecycleUpdatedAt || meta.updatedAt || null;
        out.lifecycleActorUserId = out.lifecycleActorUserId || meta.actorUserId || null;
        out.lifecycleActorRole = out.lifecycleActorRole || meta.actorRole || null;
        if (closedState === 'ACKNOWLEDGED' && !out.caregiverAcknowledgedAt) out.caregiverAcknowledgedAt = meta.acknowledgedAt || null;
      }
      return out;
    }
    return a;
  }

  function findAlertIndex(id) {
    for (var i = 0; i < state.alerts.length; i++) { if (String(state.alerts[i].id) === String(id)) return i; }
    return -1;
  }

  function upsertAlert(n) {
    var idx = findAlertIndex(n.id);
    if (idx < 0) { state.alerts.unshift(n); return; }
    var prev = state.alerts[idx];
    state.alerts[idx] = Object.assign({}, prev, n, { ts: prev.ts || n.ts });
  }

  function deviceForAlert(a) {
    var id = a && (a.deviceId || (a.device && a.device.deviceId));
    if (!id) return null;
    for (var i = 0; i < state.devices.length; i++) { if (state.devices[i] && state.devices[i].deviceId === id) return state.devices[i]; }
    return null;
  }

  function ackState(a) { return !!(a && a.caregiverAcknowledgedAt); }

  function canAckAlert(a) {
    if (!isActiveSos(a)) return false;
    var dev = deviceForAlert(a);
    if (!dev) return false;
    if (dev.relationship === 'ADMIN') return true;
    if (dev.relationship === 'CAREGIVER') {
      var perms = Array.isArray(dev.permissions) ? dev.permissions : String(dev.permissions || '').split(',');
      for (var j = 0; j < perms.length; j++) { var p = String(perms[j] || '').trim().toLowerCase(); if (p === 'sos' || p === 'manage') return true; }
      return false;
    }
    // OWNED or unknown relationship: backend denies owner caregiver-ack (Policy A).
    return false;
  }

  // Owner-only cancel. Backend enforces ownership again; this only controls the UI.
  function canCancelAlert(a) {
    if (!isActiveSos(a)) return false;
    var dev = deviceForAlert(a);
    return !!(dev && dev.relationship === 'OWNED');
  }

  function lifecycleError(action, e) {
    var status = e && e.status;
    if (status === 409) return action + ' failed: alert lifecycle already changed';
    if (status === 403) return action + ' failed: you are not authorized for this action';
    if (status === 404) return action + ' failed: alert not found';
    return action + ' failed: ' + (e && e.message ? e.message : 'unknown');
  }

  function mapAlert(a, deviceId) {
    var type = alertType(a.alertType);
    var lifecycle = String(a.lifecycleState || a.lifecycle || 'OPEN').toUpperCase();
    var aid = String(a.id || a.alertId || a.eventId || '');
    var closed = ackState(a) || !!TERMINAL_LIFECYCLE[lifecycle] || (!!aid && state.sos.terminalStates.has(aid));
    var ack = closed ? 1 : 0;
    var src = String(a.source || (a.isSimulated ? 'SIMULATED' : 'SENSOR'));
    var emTitle = (typeof EM !== 'undefined' && EM[type] ? EM[type][0] : String(a.alertType||'Alert'));
    var detText = (typeof DET !== 'undefined' && DET[type] ? DET[type] : 'Alert reported.');
    return {
      id: String(a.id || a.alertId || a.eventId || ''),
      eventId: a.eventId ? String(a.eventId) : '',
      deviceId: String(a.deviceId || deviceId || (a.device && a.device.deviceId) || ''),
      ts: parseTime(a.eventTimestamp) || Date.now(),
      type: type,
      ack: ack,
      dev: String((a.device && a.device.name) || a.deviceId || deviceId || 'Unknown'),
      pri: alertPriority(a.priority),
      title: emTitle + (a.isSimulated ? ' · SIMULATED' : ''),
      detail: detText + ' Source: ' + src + '. Delivery: ' + String(a.deliveryState || 'UNKNOWN') + '.',
      deliveryState: String(a.deliveryState || 'UNKNOWN'),
      isSimulated: !!a.isSimulated,
      alertType: String(a.alertType || ''),
      source: src,
      caregiverAcknowledgedAt: a.caregiverAcknowledgedAt || null,
      lifecycleState: lifecycle,
      lifecycleUpdatedAt: a.lifecycleUpdatedAt || null,
      lifecycleActorUserId: a.lifecycleActorUserId || null,
      lifecycleActorRole: a.lifecycleActorRole || null
    };
  }

  function applyState() {
    state.sourceLabel = labelSource(state.health.concat(state.motion, state.alerts));
    var device = activeDevice();
    state.activeId = state.activeId || (state.devices[0] && state.devices[0].deviceId) || '';

    S.devs = state.devices.map(function (d) {
      return {
        name: d.name || d.deviceId,
        id: d.deviceId,
        status: d.connectionState === 'BLE_CONNECTED' ? 'connected' : 'disconnected',
        last: parseTime(d.lastSeen) || parseTime(d.lastSync) || null,
        batt: finite(d.batteryPercent) ? d.batteryPercent : '—',
        connectionState: d.connectionState || 'UNKNOWN',
        cloudSyncState: d.cloudSyncState || 'UNKNOWN',
        lastSeen: parseTime(d.lastSeen),
        lastSync: parseTime(d.lastSync)
      };
    });

    if (device) {
      var healthTime = state.health.length ? parseTime(state.health[0].recordedAt) : null;
      S.dev.name = device.name || device.deviceId;
      S.dev.id = device.deviceId;
      S.dev.status = device.connectionState === 'BLE_CONNECTED' ? 'connected' : 'disconnected';
      S.dev.last = parseTime(device.lastSeen) || parseTime(device.lastSync) || healthTime;
      S.dev.batt = finite(device.batteryPercent) ? device.batteryPercent : '—';
      state.stale = !!(healthTime && Date.now() - healthTime > cfg.freshMs);
    } else {
      S.dev.status = 'disconnected';
      S.dev.last = null;
      S.dev.batt = '—';
      state.stale = false;
    }

    if (state.mode === "api") E = state.alerts.map(mapAlert);
    DEMO = state.mode === 'api'
      ? '<span class="tag">API · ' + state.sourceLabel + '</span>'
      : '<span class="tag">DEMO</span>';
  }

  async function refresh(options) {
    options = options || {};
    if (state.mode !== 'api') return;
    if (!state.token) {
      state.api = 'auth';
      state.authRequired = true;
      state.error = 'Backend sign-in required';
      applyState();
      render();
      return;
    }

    var deviceResult;
    try {
      deviceResult = { status: 'fulfilled', value: await api.request('/devices') };
    } catch (error) {
      deviceResult = { status: 'rejected', reason: error };
    }
    if (deviceResult.status === 'rejected' && deviceResult.reason.status === 401) {
      state.api = 'auth';
      state.authRequired = true;
      state.token = null;
      store('sv.token', null);
      state.error = 'Session expired — sign in again';
      applyState();
      render();
      return false;
    }
    if (deviceResult.status === 'rejected') {
      state.api = 'error';
      state.error = deviceResult.reason.message || 'Backend unavailable';
      applyState();
      render();
      return false;
    }
    state.devices = deviceResult.value || [];
    if (!state.activeId && state.devices.length) state.activeId = state.devices[0].deviceId;
    if (state.activeId && !state.devices.some(function (d) { return d.deviceId === state.activeId; })) {
      state.activeId = state.devices.length ? state.devices[0].deviceId : '';
    }

    var id = state.activeId;
    var path = function (prefix) { return prefix + '/' + encodeURIComponent(id) + '?deviceId=' + encodeURIComponent(id); };
    var calls = id
      ? [
          api.request('/sync/status/' + encodeURIComponent(id) + '?deviceId=' + encodeURIComponent(id)),
          api.request(path('/health/device') + '&limit=200'),
          api.request(path('/motion/device') + '&limit=100'),
          api.request(path('/alerts/device') + '&limit=100')
        ]
      : [];
    var results = await Promise.allSettled(calls);
    var failed = results.filter(function (r) { return r.status === 'rejected'; });
    state.api = 'ok';
    state.authRequired = false;
    state.error = failed.length ? 'Some backend data could not be loaded' : '';
    var prevAlerts = state.alerts || [];
    if (!id) {
      state.sync = null;
      state.health = [];
      state.motion = [];
      state.alerts = [];
    } else {
      state.sync = results[0].status === 'fulfilled' ? results[0].value : null;
      state.health = results[1].status === 'fulfilled' ? results[1].value || [] : [];
      state.motion = results[2].status === 'fulfilled' ? results[2].value || [] : [];
      if (results[3].status === 'fulfilled') {
        var nextAlerts = (results[3].value || []).map(sanitizeIncoming);
        var seenIds = new Set(nextAlerts.map(function (a) { return String(a && (a.id || a.alertId || a.eventId) || ''); }));
        prevAlerts.forEach(function (a) {
          var aid = String(a && (a.id || a.alertId || a.eventId) || '');
          if (!aid || seenIds.has(aid)) return;
          if (isActiveSos(a) && state.sos.activeIds.has(aid)) {
            nextAlerts.push(a);
            seenIds.add(aid);
          }
        });
        state.alerts = nextAlerts;
      } else {
        state.alerts = prevAlerts;
      }
    }
    state.lastUpdated = Date.now();
    applyState();
    state.alerts.forEach(function(a){
      if (!isSos(a)) return;
      var aid = String(a.id);
      state.sos.knownIds.add(aid);
      if (isClosedAlert(a)) markTerminal(a, a.lifecycleState);
      else state.sos.activeIds.add(aid);
    });
    sosUI.render(); audio.maybePlay();

    var snapshot = JSON.stringify({
      devices: state.devices,
      health: state.health.slice(0, 12),
      motion: state.motion.slice(0, 8),
      alerts: state.alerts,
      sync: state.sync,
      api: state.api,
      ws: state.ws,
      source: state.sourceLabel
    });
    var changed = snapshot !== state.snapshot;
    state.snapshot = snapshot;
    if (changed || options.force) render();
    if (state.wsClient && state.devices.length) state.wsClient.subscribe();
    return changed;
  }

  function statusStrip() {
    var cls = state.api === 'ok' ? '--ac' : state.api === 'loading' ? '--sp' : '--wn';
    var title, detail, action = '';
    if (state.api === 'auth') {
      title = 'Backend sign-in required';
      detail = 'The dashboard is not showing live data until you sign in.';
      action = '<button class="btn" data-a="sv-login">Sign in</button>';
    } else if (state.api === 'error') {
      title = 'API unavailable';
      detail = esc(state.error) + '. Cached data is not shown as live.';
      action = '<button class="btn" data-a="sv-retry">Retry</button>';
    } else if (state.api === 'loading') {
      title = 'Loading backend data…';
      detail = 'Connecting to ' + esc(resolveBaseUrl(cfg.apiBase));
    } else {
      var online = state.devices.filter(function (d) { return d.connectionState === 'BLE_CONNECTED'; }).length;
      var pending = state.sync ? state.sync.totalPending : 0;
      var syncText = state.sync && state.sync.allSynced ? 'All synced' : (pending + ' pending');
      title = 'Backend connected · ' + esc(String(online)) + '/' + esc(String(state.devices.length)) + ' BLE online · ' + esc(String(syncText));
      detail = 'Source ' + esc(state.sourceLabel) + ' · WebSocket ' + esc(state.ws) +
        (state.wsBackoff ? ' (retry in ' + (state.wsBackoff / 1000).toFixed(0) + 's)' : '') +
        ' · Updated ' + esc(ago(state.lastUpdated)) + (state.stale ? ' · readings are stale' : '');
      if (state.error) detail += ' · ' + esc(state.error);
      if (state.ws !== 'connected') action = '<button class="btn" data-a="sv-ws">Reconnect WS</button>';
    }
    return '<div data-k="sv-status"><div class="wn" role="status"><span class="chip" style="--c:var(' + cls + ')">' +
      I(state.api === 'auth' ? 'set' : 'pulse', 16) + '</span><div style="flex:1"><b>' + title + '</b>' +
      '<div class="m">' + detail + '</div></div>' + action + '</div></div>';
  }

  function motionHtml() {
    var rows = state.motion.slice(0, 5);
    var body = rows.length
      ? '<dl class="kv">' + rows.map(function (m) {
          return '<dt>' + esc(m.motionState || 'UNKNOWN') + (m.isFallDetected ? ' · fall suspected' : '') + '</dt>' +
            '<dd>' + esc(m.deviceId || '') + ' · ' + esc(dt(parseTime(m.recordedAt))) +
            ' · ' + (m.isSimulated ? 'SIMULATED' : 'SENSOR') + ' · ' + esc(m.syncStatus || 'UNKNOWN') + '</dd>';
        }).join('') + '</dl>'
      : '<div class="blk">No motion events for this device.</div>';
    return card('Motion events', body) +
      '<div class="foot">Experimental motion detection is not clinically reliable. Check in with the wearer.</div>';
  }

  function wireUi() {
    var baseMetric = metric;
    metric = function (label, val, unit, icon, color) {
      if (state.mode !== 'api') return baseMetric(label, val, unit, icon, color);
      var safeColor = /^--[a-zA-Z0-9_-]+$/.test(String(color || '')) ? color : '--m';
      if (!finite(val)) {
        return card('<span class="chip" style="--c:var(' + safeColor + ')">' + I(icon, 16) + '</span>' + esc(label),
          '<div class="val">—<small>' + esc(unit) + '</small></div><div class="bd" style="--c:var(' + safeColor + ')">Invalid or unavailable</div>');
      }
      var badge = state.stale ? 'Stale data' : (S.dev.status === 'connected' ? 'Live reading' : 'Last sync');
      return card('<span class="chip" style="--c:var(' + safeColor + ')">' + I(icon, 16) + '</span>' + esc(label),
        '<div class="val" data-n="' + esc(String(val)) + '">' + esc(String(val)) + '<small>' + esc(unit) + '</small></div>' +
        '<div class="bd" style="--c:var(' + safeColor + ')">' + esc(badge + ' · ' + state.sourceLabel) + '</div>');
    };

    var baseDev = dev;
    dev = function (full) {
      var html = baseDev(full);
      if (state.mode !== 'api') return html;
      var d = activeDevice() || {};
      var extra = '<dt>BLE state</dt><dd>' + bd(d.connectionState || 'UNKNOWN', ' --m') + '</dd>' +
        '<dt>Cloud sync state</dt><dd>' + bd(d.cloudSyncState || 'UNKNOWN', ' --ac') + '</dd>' +
        '<dt>Last seen</dt><dd>' + esc(ago(parseTime(d.lastSeen))) + '</dd>' +
        '<dt>Last sync</dt><dd>' + esc(ago(parseTime(d.lastSync))) + '</dd>';
      html = html.replace('</dl>', extra + '</dl>');
      if (full) {
        html = html.replace(/<div style="display:flex;gap:10px;margin-top:20px">[\s\S]*?<\/div><div style="margin-top:20px/, '<div style="margin-top:20px');
        html = html.replace('Multiple watches can stay connected simultaneously on the radar. Switch active watch to inspect its telemetry.',
          'Wearable BLE connects through the Android Gateway app. Switch active watch above to inspect its backend telemetry.');
      }
      return html;
    };

    var baseOverview = P.overview;
    P.overview = function () {
      return baseOverview() + (state.mode === 'api' ? motionHtml() : '');
    };

    var baseAlerts = P.alerts;
    P.alerts = function () {
      var html = baseAlerts();
      if (state.mode !== 'api') return html;
      return html.replace('Demo data only · no backend connection',
        'Backend alerts · source ' + state.sourceLabel + ' · delivery state shown on each row');
    };

    var baseBanner = HUB.banner;
    HUB.banner = function () {
      if (state.mode === 'api') return statusStrip();
      var base = baseBanner();
      if (!state.token) return '<div data-k="sv-status"><div class="wn" role="status"><span class="chip" style="--c:var(--wn)">' + (typeof I==='function'?I('set',16):'') + '</span><div style="flex:1"><b>Demo mode</b><div class="m">Sign in to connect backend SOS receiver.</div></div><button class="btn" data-a="sv-login">Sign in</button></div></div>' + (base||'');
      return base;
    };

    var baseStart = HUB.start;
    HUB.start = function () {
      if (state.mode === 'api') { go('dash'); return; }
      return baseStart();
    };

    DS.demo = false;
    DS.cur = function () {
      if (state.mode !== 'api') return { deviceId: 'WATCH_001', heartRate: 74, spo2: 97, battery: 85, fallDetected: false, sosTriggered: false };
      var latest = state.health.find(function (r) { return r && r.isValid === true; }) || null;
      var valid = function (v) { return finite(v) && latest && latest.isValid !== false; };
      var d = activeDevice() || {};
      return {
        deviceId: state.activeId || 'No device',
        heartRate: valid(latest && latest.heartRateBpm) ? latest.heartRateBpm : null,
        spo2: valid(latest && latest.spo2Percent) ? latest.spo2Percent : null,
        battery: finite(d.batteryPercent) ? d.batteryPercent : '—',
        fallDetected: state.motion.some(function (m) { return m.isFallDetected; }),
        sosTriggered: state.alerts.some(function (a) { return a.alertType === 'SOS'; }),
        recordedAt: latest ? parseTime(latest.recordedAt) : null
      };
    };
    DS.series = function (kind, period) {
      if (state.mode !== 'api') return { v: [], l: [] };
      var buckets = period === 'day' ? 24 : period === 'week' ? 7 : 30;
      var step = period === 'day' ? 3600000 : 86400000;
      var start = Date.now() - (buckets - 1) * step;
      var labels = [], values = new Array(buckets).fill(null), i;
      for (i = 0; i < buckets; i++) {
        var t = start + i * step;
        labels.push(period === 'day' ? new Date(t).getHours() + ':00' : dts(t));
      }
      var field = kind === 'hr' ? 'heartRateBpm' : 'spo2Percent';
      state.health.forEach(function (r) {
        if (!r || r.isValid === false || !finite(r[field])) return;
        var t = parseTime(r.recordedAt);
        var index = t == null ? -1 : Math.floor((t - start) / step);
        if (index >= 0 && index < buckets && values[index] === null) values[index] = r[field];
      });
      return { v: values, l: labels };
    };
  }

  function dedupeKey(event, payload) {
    var id = payload && (payload.id || payload.alertId || payload.eventId);
    var base = id ? String(id) : (payload && payload.deviceId ? String(payload.deviceId + ':' + payload.bootId + ':' + (payload.sequenceNumber ?? payload.eventSequence)) : JSON.stringify(payload||{}).slice(0,200));
    if (event === 'alert.delivery.updated' || event === 'alert.lifecycle.updated') {
      return event + ':' + base + ':' + String(payload && payload.deliveryState || '') + ':' +
        String(payload && payload.caregiverAcknowledgedAt || '') + ':' +
        String(payload && payload.lifecycleState || '') + ':' + String(payload && payload.lifecycleUpdatedAt || '');
    }
    return event + ':' + base;
  }

  function connectWs() {
    if (!state.token) return;
    if (state.wsClient) state.wsClient.disconnect();
    if (!window.io) {
      state.ws = 'unavailable';
      render();
      return;
    }
    var wsOrigin = resolveBaseUrl(cfg.wsBase);
    var isLocalWs = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(wsOrigin);
    var socket = io(wsOrigin + '/sv-health', {
      auth: { token: state.token },
      reconnection: false,
      timeout: 5000,
      transports: isLocalWs ? ['websocket', 'polling'] : ['websocket']
    });
    var attempt = 0, timer = null, stopped = false;
    var client = {
      socket: socket,
      disconnect: function () { stopped = true; clearTimeout(timer); socket.close(); },
      reconnectNow: function () { clearTimeout(timer); attempt = 0; state.wsBackoff = 0; socket.connect(); },
      subscribe: function () {
        state.devices.forEach(function (d) { socket.emit('subscribe:device', { deviceId: d.deviceId }); });
      }
    };
    state.wsClient = client;

    function isPermanentAuthError(err) {
      var msg = String((err && (err.message || err.data && err.data.message || err.data)) || err || '').toLowerCase();
      var status = err && (err.status || err.code || err.data && err.data.status);
      return status === 401 || /unauthorized|invalid token|jwt expired|missing token/.test(msg);
    }
    function stopReconnectAsAuthFailure(err) {
      stopped = true;
      clearTimeout(timer);
      state.wsBackoff = 0;
      state.ws = 'auth';
      state.api = 'auth';
      state.authRequired = true;
      state.error = 'WebSocket authentication failed — sign in again';
      state.token = null;
      store('sv.token', null);
      try { socket.close(); } catch (_) {}
      render();
    }
    function scheduleReconnect() {
      if (stopped || state.authRequired) return;
      clearTimeout(timer);
      attempt++;
      if (attempt > 10) {
        state.wsBackoff = 0;
        state.ws = 'disconnected';
        state.error = 'WebSocket reconnect failed after multiple attempts. Use Reconnect WS or refresh.';
        render();
        return;
      }
      state.wsBackoff = Math.min(30000, 1000 * Math.pow(2, attempt - 1));
      render();
      timer = setTimeout(function () { if (!stopped && !state.authRequired) socket.connect(); }, state.wsBackoff);
    }

    socket.on('connect', function () {
      attempt = 0;
      state.wsBackoff = 0;
      state.ws = 'connected';
      client.subscribe();
      fetchUnacknowledgedSos().catch(function () {}).finally(function(){ render(); });
    });
    socket.on('disconnect', function (reason) {
      if (stopped || state.authRequired) { render(); return; }
      if (isPermanentAuthError({ message: reason })) { stopReconnectAsAuthFailure({ message: reason }); return; }
      state.ws = 'disconnected';
      render();
      scheduleReconnect();
    });
    socket.on('connect_error', function (err) {
      if (isPermanentAuthError(err)) { stopReconnectAsAuthFailure(err); return; }
      state.ws = 'disconnected';
      render();
      scheduleReconnect();
    });

    ['health.record.created','motion.record.created','alert.created','device.status.updated','device.disconnected','alert.lifecycle.updated','alert.delivery.updated'].forEach(function (event) {
      socket.on(event, function (payload) {
        var key = dedupeKey(event, payload);
        if (state.seen.has(key)) return;
        state.seen.add(key);
        if (state.seen.size > 1000) state.seen.delete(state.seen.values().next().value);
        if (event === 'alert.created') {
          var n = mapAlert(sanitizeIncoming(payload || {}), payload && payload.deviceId);
          if (n && n.id) {
            upsertAlert(n);
            if (isActiveSos(n)) { state.sos.activeIds.add(String(n.id)); state.sos.knownIds.add(String(n.id)); }
            else if (isClosedAlert(n)) markTerminal(n, n.lifecycleState);
            sosUI.render();
            audio.maybePlay();
          }
        } else if (event === 'alert.lifecycle.updated' || event === 'alert.delivery.updated') {
          var uid = String(payload && (payload.alertId || payload.id || payload.eventId || '') || '');
          if (uid) {
            var idx = findAlertIndex(uid);
            var prev = idx >= 0 ? state.alerts[idx] : null;
            var prevTs = prev ? (prev.ts || parseTime(prev.eventTimestamp) || Date.now()) : null;
            var raw = Object.assign({}, payload || {}, { id: uid, alertId: uid });
            if (prev) {
              raw.eventTimestamp = raw.eventTimestamp || new Date(prevTs).toISOString();
              raw.deviceId = raw.deviceId || prev.deviceId;
              raw.alertType = raw.alertType || prev.alertType || prev.type;
            }
            var n2 = mapAlert(sanitizeIncoming(raw), raw.deviceId);
            var next = Object.assign({}, prev || {}, n2, { ts: prev ? prevTs : n2.ts });
            next.deliveryState = String(payload && payload.deliveryState || next.deliveryState || '');
            if (payload && payload.caregiverAcknowledgedAt === undefined && prev) next.caregiverAcknowledgedAt = prev.caregiverAcknowledgedAt || null;
            if (payload && payload.lifecycleUpdatedAt === undefined && prev) next.lifecycleUpdatedAt = prev.lifecycleUpdatedAt || null;
            if (payload && payload.lifecycleActorUserId === undefined && prev) next.lifecycleActorUserId = prev.lifecycleActorUserId || null;
            if (payload && payload.lifecycleActorRole === undefined && prev) next.lifecycleActorRole = prev.lifecycleActorRole || null;
            next.ack = isClosedAlert(next) ? 1 : 0;
            upsertAlert(next);
            if (isClosedAlert(next)) markTerminal(next, next.lifecycleState);
            sosUI.render();
            audio.maybePlay();
          }
        }
        refresh({ force: true }).catch(function (e) { state.error = 'Realtime refresh failed: ' + (e && e.message ? e.message : 'unknown'); try { render(); } catch (_) {} });
      });
    });
  }

  function ensurePolling() {
    if (state.pollTimer) return;
    state.pollTimer = setInterval(function () {
      if (state.mode !== 'api' || !state.token) return;
      refresh().catch(function () {});
      fetchUnacknowledgedSos().catch(function () {});
    }, cfg.pollIntervalMs);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function applyAuthSession(result, email) {
    state.token = result.token;
    state.email = (result.user && result.user.email) || email;
    state.user = result.user || parseJwtUser(result.token) || { email: state.email, role: 'USER' };
    store('sv.token', result.token);
    store('sv.email', state.email);
    store('sv.password', null);
    state.authRequired = false;
    state.error = '';
  }

  async function signIn(email, password) {
    var result = await api.login(email, password);
    applyAuthSession(result, email);
  }

  async function registerAccount(email, password, name) {
    var result = await api.register(email, password, name);
    applyAuthSession(result, email);
  }

  function signOut() {
    stopPolling();
    if (state.wsClient) {
      state.wsClient.disconnect();
      state.wsClient = null;
    }
    state.ws = 'disconnected';
    state.wsBackoff = 0;
    state.token = null;
    state.user = null;
    state.devices = [];
    state.health = [];
    state.motion = [];
    state.alerts = [];
    state.sync = null;
    state.activeId = '';
    state.sos.activeIds.clear();
    state.sos.terminalStates.clear();
    state.sos.terminalMeta.clear();
    store('sv.token', null);
    store('sv.password', null);
    state.mode = 'demo';
    state.api = 'auth';
    state.authRequired = true;
    state.error = '';
    sosUI.render();
    audio.stopLoop();
    applyState();
    render();
    if (typeof toast === 'function') toast('Signed out');
  }

  function setActiveDevice(deviceId) {
    if (!deviceId) return;
    state.activeId = String(deviceId);
    applyState();
    render();
    if (state.mode === 'api' && state.token) {
      refresh({ force: true }).catch(function () {});
    }
  }

  function openAuthModal() {
    if (typeof document === 'undefined' || !document.createElement) return;
    var existing = document.getElementById('sv-auth-modal');
    if (existing) existing.remove();
    var isRegister = false;
    var modal = document.createElement('div');
    modal.id = 'sv-auth-modal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:10050;background:rgba(0,0,0,.55);display:grid;place-items:center;padding:16px';
    modal.innerHTML =
      '<div role="dialog" aria-modal="true" aria-labelledby="sv-auth-title" style="width:100%;max-width:400px;background:var(--s,#1c1c1e);color:var(--t,#f5f5f7);border:1px solid var(--b,rgba(255,255,255,.12));border-radius:18px;padding:22px;box-shadow:0 16px 48px rgba(0,0,0,.45)">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><h2 id="sv-auth-title" style="margin:0;font-size:19px">Sign in to Watchhost</h2><button type="button" data-auth-close class="ib" aria-label="Close">✕</button></div>' +
      '<p style="margin:0 0 14px;font-size:13px;color:var(--m,#98989d)">Authenticate to load live devices, telemetry, and SOS alerts.</p>' +
      '<form id="sv-auth-form" style="display:grid;gap:10px">' +
      '<div id="sv-auth-name-wrap" style="display:none"><label style="display:block;font-size:12px;margin-bottom:4px">Display name (optional)</label><input id="sv-auth-name" type="text" autocomplete="name" style="width:100%"></div>' +
      '<div><label style="display:block;font-size:12px;margin-bottom:4px">Email</label><input id="sv-auth-email" type="email" required autocomplete="email" value="' + esc(state.email || '') + '" style="width:100%"></div>' +
      '<div><label style="display:block;font-size:12px;margin-bottom:4px">Password</label><input id="sv-auth-pass" type="password" required autocomplete="current-password" style="width:100%"></div>' +
      '<div id="sv-auth-err" style="display:none;color:var(--em,#ff453a);font-size:13px"></div>' +
      '<button id="sv-auth-submit" type="submit" class="btn p" style="margin-top:4px;width:100%">Sign in</button>' +
      '<button id="sv-auth-toggle" type="button" class="btn" style="width:100%">Need an account? Create one</button>' +
      '</form></div>';
    document.body.appendChild(modal);

    var form = modal.querySelector('#sv-auth-form');
    var nameWrap = modal.querySelector('#sv-auth-name-wrap');
    var nameInput = modal.querySelector('#sv-auth-name');
    var emailInput = modal.querySelector('#sv-auth-email');
    var passInput = modal.querySelector('#sv-auth-pass');
    var errEl = modal.querySelector('#sv-auth-err');
    var titleEl = modal.querySelector('#sv-auth-title');
    var submitBtn = modal.querySelector('#sv-auth-submit');
    var toggleBtn = modal.querySelector('#sv-auth-toggle');

    function close() { modal.remove(); }
    modal.addEventListener('click', function (ev) {
      if (ev.target === modal || ev.target.closest('[data-auth-close]')) close();
    });
    toggleBtn.addEventListener('click', function () {
      isRegister = !isRegister;
      nameWrap.style.display = isRegister ? 'block' : 'none';
      titleEl.textContent = isRegister ? 'Create Watchhost account' : 'Sign in to Watchhost';
      submitBtn.textContent = isRegister ? 'Create account' : 'Sign in';
      toggleBtn.textContent = isRegister ? 'Already have an account? Sign in' : 'Need an account? Create one';
      errEl.style.display = 'none';
    });
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      errEl.style.display = 'none';
      submitBtn.disabled = true;
      submitBtn.textContent = isRegister ? 'Creating account…' : 'Signing in…';
      try {
        if (isRegister) {
          await registerAccount(emailInput.value.trim(), passInput.value, nameInput.value);
        } else {
          await signIn(emailInput.value.trim(), passInput.value);
        }
        close();
        state.mode = 'api';
        applyState();
        render();
        await refresh({ force: true });
        await fetchUnacknowledgedSos();
        ensurePolling();
        go('dash');
        if (state.api !== 'auth') connectWs();
        if (typeof toast === 'function') toast(isRegister ? 'Account created & signed in' : 'Signed in to Watchhost');
      } catch (error) {
        errEl.textContent = error && error.message ? error.message : 'Authentication failed';
        errEl.style.display = 'block';
        submitBtn.disabled = false;
        submitBtn.textContent = isRegister ? 'Create account' : 'Sign in';
      }
    });
    emailInput.focus();
  }

  async function startApi() {
    state.mode = 'api';
    state.api = 'loading';
    applyState();
    render();
    await refresh({ force: true });
    await fetchUnacknowledgedSos();
    go('dash');
    if (state.api !== 'auth') connectWs();
    ensurePolling();
  }

  document.addEventListener('click', async function (event) {
    var el = event.target.closest && event.target.closest('[data-a]');
    if (!el) return;
    var action = el.dataset.a;
    if (action === 'sv-login') {
      openAuthModal();
    } else if (action === 'sv-logout') {
      signOut();
    } else if (action === 'sv-retry') {
      await refresh({ force: true });
    } else if (action === 'sv-ws') {
      if (state.wsClient) state.wsClient.reconnectNow();
      else connectWs();
    }
  }, true);

  async function ackAlert(id) {
    try {
      await ackCaregiver(id);
      S.ev = null;
      toast('Alert acknowledged');
    } catch (error) {
      toast('Could not acknowledge: ' + (error && error.message ? error.message : error));
    }
  }

  async function ackAll() {
    var open = state.alerts.filter(function (a) { return isActiveSos(a) && canAckAlert(a); });
    var blocked = state.alerts.filter(function (a) { return isActiveSos(a) && !canAckAlert(a); }).length;
    if (!open.length) { toast(blocked ? 'No alerts you are authorized to acknowledge' : 'No open alerts'); return; }
    var ok = 0;
    for (var i = 0; i < open.length; i++) { try { await ackCaregiver(open[i].id); ok++; } catch (_) {} }
    var msg = ok + ' of ' + open.length + ' alerts acknowledged';
    if (blocked) msg += ' (' + blocked + ' not authorized)';
    toast(msg);
  }

  window.SV = {
    state: state,
    config: cfg,
    api: api,
    refresh: refresh,
    setActiveDevice: setActiveDevice,
    signOut: signOut,
    ackAlert: ackAlert,
    ackAll: ackAll,
    ackCaregiver: ackCaregiver,
    cancelAlert: cancelSos,
    connectWs: connectWs,
    fetchUnacknowledgedSos: fetchUnacknowledgedSos,
    canAckAlert: canAckAlert,
    canCancelAlert: canCancelAlert,
    enableAudio: function(){ return audio.unlock(); },
    muteAlarm: function(ms){ audio.muteTemp(ms); },
    disableAudio: function(){ audio.setEnabled(false); },
    setToken: function (token) { state.token = token; store('sv.token', token); },
    start: startApi,
    _test: {
      esc: esc, alertIdentity: alertIdentity, isSos: isSos, dedupeKey: dedupeKey,
      mapAlert: mapAlert, ackState: ackState, canAckAlert: canAckAlert,
      canCancelAlert: canCancelAlert, cancelAlert: cancelSos,
      isTerminalLifecycle: isTerminalLifecycle, isActiveSos: isActiveSos,
      renderSos: function(){ sosUI.render(); return sosUI.el; },
      bannerEl: function(){ return sosUI.el; },
      audioState: function(){ return { timer: !!audio.timer, blocked: state.sos.blocked, mutedUntil: state.sos.mutedUntil }; }
    }
  };

  window.addEventListener('beforeunload', function () {
    if (state.wsClient) state.wsClient.disconnect();
  });

  (async function init() {
    try {
      var response = await fetch('./assets/config.json', { cache: 'no-store' });
      if (response.ok) Object.assign(cfg, await response.json());
    } catch (_) { /* file:// fallback uses defaults */ }
    wireUi();
    sosUI.ensure(); sosUI.render();
    if (state.token) startApi();
    else {
      state.mode = 'demo';
      applyState();
      render();
    }
  })();
})();
