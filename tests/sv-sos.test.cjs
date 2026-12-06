// Minimal node test for SV SOS receiver pure logic
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SV_PATH = path.join(__dirname, '..', 'public', 'assets', 'js', 'sv-integration.js');

function makeEnv(options) {
  options = options || {};
  const store = {};
  const listeners = {};
  const created = [];
  const confirms = [];
  const audioStats = { starts: 0 };
  const mkEl = () => { const e = { style:{}, innerHTML:'', textContent:'', _bound:false, isConnected:true, addEventListener:()=>{}, setAttribute:()=>{}, getAttribute:()=>null, removeAttribute:()=>{} }; created.push(e); return e; };
  const document = {
    readyState: 'complete',
    getElementById: () => null,
    createElement: () => mkEl(),
    body: { insertBefore: ()=>{}, firstChild:null },
    addEventListener: (k,fn)=>{ (listeners[k]=listeners[k]||[]).push(fn); },
    querySelector: ()=>null,
  };
  const localStorage = { getItem:k=>store[k]||null, setItem:(k,v)=>{store[k]=String(v);}, removeItem:k=>{delete store[k];} };
  class AudioCtx {
    constructor(){ this.state='suspended'; this.currentTime=0; this.destination={}; }
    resume(){ this.state='running'; return Promise.resolve(); }
    createOscillator(){ return { type:'sine', frequency:{setValueAtTime(){}}, connect(){}, start(){ audioStats.starts++; }, stop(){} }; }
    createGain(){ return { gain:{value:0,setValueAtTime(){},exponentialRampToValueAtTime(){}}, connect(){} }; }
  }
  const window = { AudioContext: options.noAudioContext ? undefined : AudioCtx, addEventListener:()=>{}, SV_onData:null, io: undefined, location:{href:''}, confirm:(msg)=>{ confirms.push(String(msg)); return true; } };
  window.window = window;
  const ctx = vm.createContext({
    window, document, localStorage, fetch: async()=>{ throw new Error('no fetch'); },
    io: undefined, console,
    setTimeout: options.setTimeout || setTimeout,
    clearTimeout: options.clearTimeout || clearTimeout,
    setInterval: options.setInterval || setInterval,
    clearInterval: options.clearInterval || clearInterval,
    Date, JSON, Promise, URL, encodeURIComponent, AbortController,
    // HTML globals used by sv-integration
    S:{dev:{},ev:null,toast:null}, E:[], DEMO:'', HUB:{banner:()=>'',start:()=>{}}, P:{overview:()=>'',alerts:()=>''}, DS:{demo:false,cur:()=>({}),series:()=>({v:[],l:[]})},
    EM:{sos:['SOS','--em','alert'],fall:['Fall','--wn','alert'],hr:['HR','--em','hr'],spo2:['SpO2','--wn','sp'],disc:['Disc','--m','wifi'],batt:['Batt','--wn','batt'],meas:['Meas','--m','pulse']},
    DET:{sos:'sos',fall:'fall',hr:'hr',spo2:'spo2',disc:'disc',batt:'batt',meas:'meas'},
    AT:['sos','fall','hr','spo2','disc','batt'],
    I:()=>'', bd:(t)=>`<span>${t}</span>`, card:(t,b)=>t+b, metric:()=>'', dev:()=>'', ago:()=>'ago', dt:()=>'dt', dts:()=>'d', finite:Number.isFinite, parseTime:(v)=>{ if(!v) return null; const t=new Date(v).getTime(); return Number.isFinite(t)?t:null; },
    render:()=>{}, toast:()=>{}, go:()=>{},
  });
  ctx.window = ctx.window; // self ref
  ctx.globalThis = ctx;
  return { ctx, store, window: ctx.window, document, created, confirms, audioStats, audioCtxClass: AudioCtx };
}

function loadWithSocket(extraFetch, envOptions) {
  const env = makeEnv(envOptions);
  const handlers = {};
  const socket = {
    on: (ev, fn) => { handlers[ev] = fn; },
    emit: () => {},
    connect: () => {},
    close: () => { socket.closed = true; },
    disconnect: () => { socket.closed = true; },
    connected: false,
    closed: false,
  };
  env.ctx.io = () => socket;
  env.ctx.window.io = env.ctx.io;
  env.ctx.fetch = extraFetch || (async () => ({ ok:true, status:200, text: async()=>JSON.stringify([]) }));
  vm.runInContext(fs.readFileSync(SV_PATH, 'utf8'), env.ctx, { filename: 'sv-integration.js' });
  const SV = env.ctx.window.SV;
  SV.state.token = 'tok';
  SV.state.mode = 'api';
  SV.state.activeId = 'D1';
  SV.state.devices = [{ deviceId:'D1', name:'D1', relationship:'OWNED' }];
  SV.connectWs();
  return { env, SV, handlers, socket };
}

function tick() { return new Promise(r => setTimeout(r, 20)); }

function okJson(value) { return { ok:true, status:200, text: async()=>JSON.stringify(value) }; }
function failJson(status, body) { return { ok:false, status:status, text: async()=>JSON.stringify(body || {message:'failed'}) }; }

function openAlert(id, deviceId, extra) {
  return Object.assign({
    id: id,
    alertType: 'SOS',
    eventTimestamp: '2026-01-01T00:00:00Z',
    deviceId: deviceId || 'D1',
    caregiverAcknowledgedAt: null,
    deliveryState: 'SERVER_ACKNOWLEDGED',
    source: 'ANDROID_APP',
    lifecycleState: 'OPEN'
  }, extra || {});
}

function loadSV() {
  const env = makeEnv();
  const code = fs.readFileSync(SV_PATH, 'utf8');
  vm.runInContext(code, env.ctx, { filename: 'sv-integration.js' });
  return env;
}

(async () => {
  // 1. dedupe key normalizes id/alertId/eventId
  {
    const { ctx } = loadSV();
    const SV = ctx.window.SV;
    const k1 = SV._test.dedupeKey('alert.created', { id:'A1' });
    const k2 = SV._test.dedupeKey('alert.created', { eventId:'A1' });
    const k3 = SV._test.dedupeKey('alert.created', { alertId:'A1' });
    assert.strictEqual(k1, 'alert.created:A1');
    assert.strictEqual(k2, 'alert.created:A1');
    // alertId also normalized
    assert.strictEqual(k3, 'alert.created:A1');
  }

  // 2. delivery update dedupe does not collide on same alert different state
  {
    const { ctx } = loadSV();
    const SV = ctx.window.SV;
    const a = SV._test.dedupeKey('alert.delivery.updated', { alertId:'A1', deliveryState:'SENT_TO_SERVER' });
    const b = SV._test.dedupeKey('alert.delivery.updated', { alertId:'A1', deliveryState:'SERVER_ACKNOWLEDGED' });
    assert.notStrictEqual(a,b);
  }

  // 3. caregiver ack is authoritative for ackState
  {
    const { ctx } = loadSV();
    const SV = ctx.window.SV;
    assert.strictEqual(SV._test.ackState({ deliveryState:'SERVER_ACKNOWLEDGED' }), false);
    assert.strictEqual(SV._test.ackState({ caregiverAcknowledgedAt:'2026-01-01T00:00:00Z' }), true);
  }

  // 4. mapAlert normalizes SOS and keeps caregiverAcknowledgedAt
  {
    const { ctx } = loadSV();
    const SV = ctx.window.SV;
    const m = SV._test.mapAlert({ id:'1', alertType:'SOS', source:'ANDROID_APP', deliveryState:'SERVER_ACKNOWLEDGED', eventTimestamp:'2026-01-01T00:00:00Z', isSimulated:false, deviceId:'PHONE_1' });
    assert.strictEqual(SV._test.isSos(m), true);
    assert.strictEqual(m.ack, 0);
    assert.strictEqual(m.source, 'ANDROID_APP');
  }

  // 5. alertIdentity normalizes
  {
    const { ctx } = loadSV();
    const SV = ctx.window.SV;
    assert.strictEqual(SV._test.alertIdentity({id:'x'}), 'x');
    assert.strictEqual(SV._test.alertIdentity({alertId:'y'}), 'y');
    assert.strictEqual(SV._test.alertIdentity({eventId:'z'}), 'z');
  }

  // 6. esc escapes HTML
  {
    const { ctx } = loadSV();
    const SV = ctx.window.SV;
    assert.strictEqual(SV._test.esc('<img onerror=1>'), '&lt;img onerror=1&gt;');
  }

  // 7. C0: api.get/api.patch exist and work
  {
    const env = makeEnv();
    const calls = [];
    env.ctx.fetch = async (url, opts) => {
      calls.push({ url: String(url), method: (opts&&opts.method)||'GET', body: opts&&opts.body });
      if (String(url).includes('/alerts/unacknowledged')) return { ok:true, status:200, text: async()=>JSON.stringify([{id:'A1',alertType:'SOS',eventTimestamp:'2026-01-01T00:00:00Z',deviceId:'D1',caregiverAcknowledgedAt:null,deliveryState:'SERVER_ACKNOWLEDGED',source:'ANDROID_APP'}]) };
      if (String(url).includes('/caregiver-ack')) return { ok:true, status:200, text: async()=>JSON.stringify({id:'A1',caregiverAcknowledgedAt:'2026-01-01T00:01:00Z'}) };
      if (String(url).includes('/devices')) return { ok:true, status:200, text: async()=>JSON.stringify([{deviceId:'D1',name:'D1'}]) };
      return { ok:true, status:200, text: async()=>JSON.stringify([]) };
    };
    const code = fs.readFileSync(SV_PATH, 'utf8');
    vm.runInContext(code, env.ctx, { filename: 'sv-integration.js' });
    const SV = env.ctx.window.SV;
    SV.state.token = 'tok';
    SV.state.mode = 'api';
    assert.strictEqual(typeof SV.api.get, 'function');
    assert.strictEqual(typeof SV.api.patch, 'function');
    const items = await SV.fetchUnacknowledgedSos();
    assert.ok(Array.isArray(items));
    assert.ok(calls.some(c => c.url.includes('/alerts/unacknowledged')));
    await SV.ackCaregiver('A1');
    assert.ok(calls.some(c => c.method === 'PATCH' && c.url.includes('/caregiver-ack')));
  }

  // 8. H3: cross-device active SOS ack button preserved after refresh
  {
    const env = makeEnv();
    env.ctx.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return { ok:true, status:200, text: async()=>JSON.stringify([{deviceId:'WATCH_A',name:'A'}]) };
      if (u.includes('/alerts/unacknowledged')) return { ok:true, status:200, text: async()=>JSON.stringify([{id:'B1',alertType:'SOS',eventTimestamp:'2026-01-01T00:00:00Z',deviceId:'WATCH_B',caregiverAcknowledgedAt:null,deliveryState:'SERVER_ACKNOWLEDGED',source:'ANDROID_APP',device:{deviceId:'WATCH_B',name:'B'}}]) };
      if (u.includes('/alerts/device/')) return { ok:true, status:200, text: async()=>JSON.stringify([]) };
      if (u.includes('/sync/status/')) return { ok:true, status:200, text: async()=>JSON.stringify({allSynced:true,totalPending:0}) };
      return { ok:true, status:200, text: async()=>JSON.stringify([]) };
    };
    const code = fs.readFileSync(SV_PATH, 'utf8');
    vm.runInContext(code, env.ctx, { filename: 'sv-integration.js' });
    const SV = env.ctx.window.SV;
    SV.state.token='tok'; SV.state.mode='api'; SV.state.activeId='WATCH_A';
    await SV.fetchUnacknowledgedSos();
    assert.ok(SV.state.sos.activeIds.has('B1'));
    await SV.refresh({force:true});
    assert.ok(SV.state.sos.activeIds.has('B1'), 'active SOS should remain after poll/refresh');
    const hasB1 = SV.state.alerts.some(a => String(a.id) === 'B1');
    assert.ok(hasB1, 'cross-device active SOS alert should remain in state.alerts for banner/ack');
  }

  // 9. M2: ack success + refresh failure should not report ack failed
  {
    const env = makeEnv();
    let patchOk = false;
    env.ctx.fetch = async (url, opts) => {
      const u = String(url); const m = (opts&&opts.method)||'GET';
      if (u.includes('/caregiver-ack') && m==='PATCH') { patchOk = true; return { ok:true, status:200, text: async()=>JSON.stringify({id:'A1',caregiverAcknowledgedAt:'2026-01-01T00:01:00Z'}) }; }
      if (u.includes('/devices')) return { ok:false, status:500, text: async()=>JSON.stringify({message:'boom'}) };
      return { ok:true, status:200, text: async()=>JSON.stringify([]) };
    };
    const code = fs.readFileSync(SV_PATH, 'utf8');
    vm.runInContext(code, env.ctx, { filename: 'sv-integration.js' });
    const SV = env.ctx.window.SV;
    SV.state.token='tok'; SV.state.mode='api';
    SV.state.alerts=[{id:'A1',type:'sos',alertType:'SOS',caregiverAcknowledgedAt:null,ack:0,ts:Date.now(),dev:'D1',deviceId:'D1',source:'ANDROID_APP',deliveryState:'SERVER_ACKNOWLEDGED'}];
    SV.state.sos.activeIds.add('A1');
    let threw = false;
    try { await SV.ackCaregiver('A1'); } catch(_) { threw = true; }
    assert.ok(patchOk, 'PATCH should have succeeded');
    assert.strictEqual(threw, false, 'ack should not throw when PATCH succeeded but refresh failed');
    assert.ok(!SV.state.sos.activeIds.has('A1'), 'SOS should be cleared after successful ack');
    assert.ok(!/^Ack failed/i.test(String(SV.state.error||'')), 'error should not claim ack failed');
    assert.ok(/Acknowledged on server, but refresh failed/i.test(String(SV.state.error||'')), 'should surface refresh failure separately');
  }

  // 10. M3: auth connect_error should stop reconnect loop and require sign-in
  {
    const env = makeEnv();
    const handlers = {};
    const socket = {
      on: (ev, fn) => { handlers[ev]=fn; },
      emit: () => {},
      connect: () => { socket.connected = true; },
      close: () => { socket.closed = true; },
      disconnect: () => { socket.closed = true; },
      connected: false,
      closed: false,
    };
    env.ctx.io = () => socket;
    env.ctx.window.io = env.ctx.io;
    const code = fs.readFileSync(SV_PATH, 'utf8');
    vm.runInContext(code, env.ctx, { filename: 'sv-integration.js' });
    const SV = env.ctx.window.SV;
    SV.state.token='tok'; SV.state.mode='api'; SV.state.devices=[{deviceId:'D1'}];
    SV.connectWs();
    handlers['connect_error'] && handlers['connect_error']({ message: 'Unauthorized' });
    // Simulate socket close triggering disconnect; auth state must not be overwritten.
    handlers['disconnect'] && handlers['disconnect']('io client disconnect');
    assert.strictEqual(SV.state.authRequired, true, 'auth failure should set authRequired');
    assert.strictEqual(SV.state.ws, 'auth', 'disconnect after auth failure must not overwrite ws=auth');
    assert.ok(!SV.state.token, 'token should be cleared on permanent auth failure');
  }

  // 11. H3: conservative reconciliation - partial unack response must not drop unknown active SOS without ack evidence
  {
    const env = makeEnv();
    let call = 0;
    env.ctx.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return { ok:true, status:200, text: async()=>JSON.stringify([{deviceId:'WATCH_A',name:'A'}]) };
      if (u.includes('/sync/status/')) return { ok:true, status:200, text: async()=>JSON.stringify({allSynced:true,totalPending:0}) };
      if (u.includes('/alerts/device/')) return { ok:true, status:200, text: async()=>JSON.stringify([]) };
      if (u.includes('/alerts/unacknowledged')) {
        call++;
        if (call === 1) return { ok:true, status:200, text: async()=>JSON.stringify([{id:'B1',alertType:'SOS',eventTimestamp:'2026-01-01T00:00:00Z',deviceId:'WATCH_B',caregiverAcknowledgedAt:null,deliveryState:'SERVER_ACKNOWLEDGED',source:'ANDROID_APP',device:{deviceId:'WATCH_B',name:'B'}}]) };
        if (call === 2) return { ok:true, status:200, text: async()=>JSON.stringify([]) }; // partial/missing, no ack evidence
        return { ok:true, status:200, text: async()=>JSON.stringify([{id:'B1',alertType:'SOS',eventTimestamp:'2026-01-01T00:00:00Z',deviceId:'WATCH_B',caregiverAcknowledgedAt:'2026-01-01T00:05:00Z',deliveryState:'SERVER_ACKNOWLEDGED',source:'ANDROID_APP',device:{deviceId:'WATCH_B',name:'B'}}]) };
      }
      return { ok:true, status:200, text: async()=>JSON.stringify([]) };
    };
    const code = fs.readFileSync(SV_PATH, 'utf8');
    vm.runInContext(code, env.ctx, { filename: 'sv-integration.js' });
    await new Promise(r => setTimeout(r, 20));
    const SV = env.ctx.window.SV;
    if (SV.state.pollTimer) { clearInterval(SV.state.pollTimer); SV.state.pollTimer = null; }
    SV.state.token='tok'; SV.state.mode='api'; SV.state.activeId='WATCH_A'; SV.state.devices=[{deviceId:'WATCH_A',name:'A'}];
    await SV.fetchUnacknowledgedSos();
    assert.ok(SV.state.sos.activeIds.has('B1'), 'initial SOS should be active');
    await SV.fetchUnacknowledgedSos();
    assert.ok(SV.state.sos.activeIds.has('B1'), 'partial response without ack evidence must not drop active SOS');
    await SV.fetchUnacknowledgedSos();
    assert.ok(!SV.state.sos.activeIds.has('B1'), 'explicit ack evidence should clear active SOS');
    const rec = SV.state.alerts.find(a => String(a.id) === 'B1');
    assert.ok(rec && rec.caregiverAcknowledgedAt, 'acked record should be updated');
  }

  // P2.2-1. Owner sees Cancel SOS only for own eligible events.
  {
    const env = loadSV();
    const SV = env.ctx.window.SV;
    SV.state.mode = 'api';
    SV.state.devices = [
      { deviceId:'D1', relationship:'OWNED' },
      { deviceId:'D2', relationship:'CAREGIVER', permissions:['sos','manage'] }
    ];
    const own = SV._test.mapAlert(openAlert('OWN1','D1'));
    const other = SV._test.mapAlert(openAlert('OTH1','D2'));
    const closed = SV._test.mapAlert(openAlert('DONE1','D1',{ lifecycleState:'CANCELLED_BY_OWNER' }));
    SV.state.alerts = [own, other];
    SV.state.sos.activeIds.add(own.id);
    assert.strictEqual(SV.canCancelAlert(own), true, 'owner should see cancel for own OPEN SOS');
    assert.strictEqual(SV.canCancelAlert(other), false, 'owner relationship must not apply to another device');
    assert.strictEqual(SV.canCancelAlert(closed), false, 'terminal SOS must not be cancellable');
    const banner = SV._test.renderSos();
    assert.match(banner.innerHTML, /data-sos="cancel"/);
    assert.doesNotMatch(banner.innerHTML, /data-sos="ack"/, 'owner must not be offered caregiver acknowledge');
    assert.match(banner.innerHTML, /does NOT confirm/i);
  }

  // P2.2-2. Caregiver sees Acknowledge only with valid permissions; never Cancel.
  {
    const env = loadSV();
    const SV = env.ctx.window.SV;
    SV.state.mode = 'api';
    SV.state.devices = [
      { deviceId:'D1', relationship:'CAREGIVER', permissions:['sos'] },
      { deviceId:'D2', relationship:'CAREGIVER', permissions:[] },
      { deviceId:'D3', relationship:'ADMIN', permissions:[] }
    ];
    const allowed = SV._test.mapAlert(openAlert('ACK1','D1'));
    const denied = SV._test.mapAlert(openAlert('ACK2','D2'));
    const admin = SV._test.mapAlert(openAlert('ACK3','D3'));
    assert.strictEqual(SV.canAckAlert(allowed), true);
    assert.strictEqual(SV.canAckAlert(denied), false, 'caregiver without sos/manage must not ack');
    assert.strictEqual(SV.canAckAlert(admin), true);
    assert.strictEqual(SV.canCancelAlert(allowed), false);
    SV.state.alerts = [allowed];
    SV.state.sos.activeIds.add(allowed.id);
    const banner = SV._test.renderSos();
    assert.match(banner.innerHTML, /data-sos="ack"/);
    assert.doesNotMatch(banner.innerHTML, /data-sos="cancel"/);
  }

  // P2.2-3. View-only user sees neither action.
  {
    const env = loadSV();
    const SV = env.ctx.window.SV;
    SV.state.mode = 'api';
    SV.state.devices = [{ deviceId:'D1', relationship:'VIEWER', permissions:[] }];
    const a = SV._test.mapAlert(openAlert('VIEW1','D1'));
    SV.state.alerts = [a];
    SV.state.sos.activeIds.add(a.id);
    assert.strictEqual(SV.canCancelAlert(a), false);
    assert.strictEqual(SV.canAckAlert(a), false);
    const banner = SV._test.renderSos();
    assert.doesNotMatch(banner.innerHTML, /data-sos="cancel"/);
    assert.doesNotMatch(banner.innerHTML, /data-sos="ack"/);
    assert.match(banner.innerHTML, /do not have permission/i);
  }

  // P2.2-4. Cancel UI waits for backend success before changing state.
  {
    const env = makeEnv();
    let resolveCancel = null;
    env.ctx.fetch = async (url, opts) => {
      const u = String(url), m = (opts && opts.method) || 'GET';
      if (u.includes('/cancel')) return new Promise(r => { resolveCancel = r; });
      if (u.includes('/devices')) return failJson(500, { message:'boom' });
      return okJson([]);
    };
    vm.runInContext(fs.readFileSync(SV_PATH, 'utf8'), env.ctx, { filename:'sv-integration.js' });
    const SV = env.ctx.window.SV;
    SV.state.token = 'tok';
    SV.state.mode = 'api';
    SV.state.devices = [{ deviceId:'D1', relationship:'OWNED' }];
    const raw = openAlert('CXL1','D1');
    SV.state.alerts = [SV._test.mapAlert(raw)];
    SV.state.sos.activeIds.add('CXL1');
    const pending = SV.cancelAlert('CXL1');
    assert.strictEqual(env.confirms.length, 1, 'cancel must require confirmation');
    assert.match(env.confirms[0], /does NOT confirm/i);
    assert.ok(resolveCancel, 'cancel request should have been issued');
    assert.ok(SV.state.sos.activeIds.has('CXL1'), 'UI must not clear alarm before server success');
    assert.strictEqual(SV.state.alerts[0].lifecycleState, 'OPEN');
    resolveCancel(okJson(Object.assign({}, raw, {
      lifecycleState:'CANCELLED_BY_OWNER',
      lifecycleUpdatedAt:'2026-01-01T00:02:00Z',
      lifecycleActorUserId:'owner-1',
      lifecycleActorRole:'OWNER',
      duplicate:false
    })));
    await pending;
    assert.ok(!SV.state.sos.activeIds.has('CXL1'));
    assert.strictEqual(SV.state.alerts[0].lifecycleState, 'CANCELLED_BY_OWNER');
    assert.strictEqual(SV.state.alerts[0].lifecycleActorUserId, 'owner-1');
  }

  // P2.2-5. Acknowledge UI waits for backend success before changing state.
  {
    const env = makeEnv();
    let resolveAck = null;
    env.ctx.fetch = async (url, opts) => {
      const u = String(url), m = (opts && opts.method) || 'GET';
      if (u.includes('/caregiver-ack') && m === 'PATCH') return new Promise(r => { resolveAck = r; });
      if (u.includes('/devices')) return failJson(500, { message:'boom' });
      return okJson([]);
    };
    vm.runInContext(fs.readFileSync(SV_PATH, 'utf8'), env.ctx, { filename:'sv-integration.js' });
    const SV = env.ctx.window.SV;
    SV.state.token = 'tok';
    SV.state.mode = 'api';
    SV.state.devices = [{ deviceId:'D1', relationship:'CAREGIVER', permissions:['sos'] }];
    const raw = openAlert('ACKWAIT1','D1');
    SV.state.alerts = [SV._test.mapAlert(raw)];
    SV.state.sos.activeIds.add('ACKWAIT1');
    const pending = SV.ackCaregiver('ACKWAIT1');
    assert.ok(resolveAck, 'ack request should have been issued');
    assert.ok(SV.state.sos.activeIds.has('ACKWAIT1'), 'UI must not clear alarm before server success');
    assert.strictEqual(SV.state.alerts[0].ack, 0);
    resolveAck(okJson(Object.assign({}, raw, {
      caregiverAcknowledgedAt:'2026-01-01T00:02:00Z',
      lifecycleState:'ACKNOWLEDGED',
      lifecycleUpdatedAt:'2026-01-01T00:02:00Z',
      lifecycleActorUserId:'care-1',
      lifecycleActorRole:'CAREGIVER'
    })));
    await pending;
    assert.ok(!SV.state.sos.activeIds.has('ACKWAIT1'));
    assert.strictEqual(SV.state.alerts[0].ack, 1);
    assert.strictEqual(SV.state.alerts[0].lifecycleState, 'ACKNOWLEDGED');
  }

  // P2.2-6. Duplicate Socket.IO events do not duplicate alerts or sounds.
  {
    const fetcher = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return okJson([{ deviceId:'D1', relationship:'OWNED' }]);
      if (u.includes('/alerts/device/')) return okJson([openAlert('DUP1','D1')]);
      if (u.includes('/sync/status/')) return okJson({ allSynced:true, totalPending:0 });
      return okJson([]);
    };
    const { env, SV, handlers } = loadWithSocket(fetcher);
    await SV.enableAudio();
    env.audioStats.starts = 0;
    handlers['alert.created'](openAlert('DUP1','D1'));
    handlers['alert.created'](openAlert('DUP1','D1'));
    await tick();
    assert.strictEqual(SV.state.alerts.filter(a => String(a.id) === 'DUP1').length, 1);
    assert.ok(SV.state.sos.activeIds.has('DUP1'));
    assert.strictEqual(env.audioStats.starts, 3, 'only one alarm tone sequence should be started');
  }

  // P2.2-7. Reconnect recovery preserves terminal states; stale unacknowledged payload cannot resurrect.
  {
    const fetcher = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return okJson([{ deviceId:'D1', relationship:'OWNED' }]);
      if (u.includes('/alerts/device/')) return okJson([openAlert('RC1','D1')]);
      if (u.includes('/alerts/unacknowledged')) return okJson([openAlert('RC1','D1')]);
      if (u.includes('/sync/status/')) return okJson({ allSynced:true, totalPending:0 });
      return okJson([]);
    };
    const { SV, handlers } = loadWithSocket(fetcher);
    handlers['alert.created'](openAlert('RC1','D1'));
    await tick();
    handlers['alert.lifecycle.updated']({
      alertId:'RC1', deviceId:'D1', alertType:'SOS', lifecycleState:'CANCELLED_BY_OWNER',
      previousLifecycleState:'OPEN', lifecycleUpdatedAt:'2026-01-01T00:02:00Z',
      caregiverAcknowledgedAt:null, deliveryState:'SERVER_ACKNOWLEDGED', alertType:'SOS'
    });
    await tick();
    assert.ok(!SV.state.sos.activeIds.has('RC1'));
    handlers['disconnect']('transport close');
    handlers['connect']();
    await tick();
    const rec = SV.state.alerts.find(a => String(a.id) === 'RC1');
    assert.ok(rec, 'terminal alert should remain visible in history');
    assert.strictEqual(rec.lifecycleState, 'CANCELLED_BY_OWNER', 'reconnect must not resurrect cancelled SOS');
    assert.ok(!SV.state.sos.activeIds.has('RC1'));
    assert.strictEqual(SV.state.sos.terminalStates.get('RC1'), 'CANCELLED_BY_OWNER');
  }

  // P2.2-8. Cancelled SOS stops the correct alarm only when no active SOS remains.
  {
    const fetcher = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return okJson([{ deviceId:'D1', relationship:'OWNED' }]);
      if (u.includes('/alerts/device/')) return okJson([openAlert('AL1','D1'), openAlert('AL2','D1')]);
      if (u.includes('/sync/status/')) return okJson({ allSynced:true, totalPending:0 });
      return okJson([]);
    };
    const { env, SV, handlers } = loadWithSocket(fetcher);
    await SV.enableAudio();
    env.audioStats.starts = 0;
    handlers['alert.created'](openAlert('AL1','D1'));
    handlers['alert.created'](openAlert('AL2','D1'));
    await tick();
    assert.strictEqual(SV._test.audioState().timer, true, 'alarm should be running for two active SOS');
    handlers['alert.lifecycle.updated']({ alertId:'AL1', lifecycleState:'CANCELLED_BY_OWNER', lifecycleUpdatedAt:'2026-01-01T00:02:00Z', caregiverAcknowledgedAt:null, alertType:'SOS' });
    await tick();
    assert.ok(!SV.state.sos.activeIds.has('AL1'));
    assert.ok(SV.state.sos.activeIds.has('AL2'));
    assert.strictEqual(SV._test.audioState().timer, true, 'other active SOS must keep the alarm');
    handlers['alert.lifecycle.updated']({ alertId:'AL2', lifecycleState:'CANCELLED_BY_OWNER', lifecycleUpdatedAt:'2026-01-01T00:03:00Z', caregiverAcknowledgedAt:null, alertType:'SOS' });
    await tick();
    assert.ok(!SV.state.sos.activeIds.has('AL2'));
    assert.strictEqual(SV._test.audioState().timer, false, 'alarm stops when no active SOS remains');
  }

  // P2.2-9. Acknowledged SOS is not displayed as resolved.
  {
    const fetcher = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return okJson([{ deviceId:'D1', relationship:'CAREGIVER', permissions:['sos'] }]);
      if (u.includes('/alerts/device/')) return okJson([openAlert('AK1','D1')]);
      if (u.includes('/sync/status/')) return okJson({ allSynced:true, totalPending:0 });
      return okJson([]);
    };
    const { SV, handlers } = loadWithSocket(fetcher);
    handlers['alert.created'](openAlert('AK1','D1'));
    handlers['alert.lifecycle.updated']({
      alertId:'AK1', lifecycleState:'ACKNOWLEDGED', lifecycleUpdatedAt:'2026-01-01T00:02:00Z',
      caregiverAcknowledgedAt:'2026-01-01T00:02:00Z', lifecycleActorUserId:'care-1',
      lifecycleActorRole:'CAREGIVER', alertType:'SOS'
    });
    await tick();
    const rec = SV.state.alerts.find(a => String(a.id) === 'AK1');
    assert.ok(rec);
    assert.strictEqual(rec.lifecycleState, 'ACKNOWLEDGED');
    assert.notStrictEqual(rec.lifecycleState, 'RESOLVED');
    assert.ok(rec.caregiverAcknowledgedAt);
    assert.strictEqual(rec.lifecycleActorUserId, 'care-1');
    assert.ok(!SV.state.sos.activeIds.has('AK1'));
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    assert.match(html, /Cancelled by owner/);
    assert.match(html, /Acknowledgement means received by an authorized caregiver; the alert is not resolved/i);
    assert.match(html, /does not confirm safety/i);
  }

  // P2.2-10. Stale polling cannot resurrect terminal events.
  {
    const fetcher = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return okJson([{ deviceId:'D1', relationship:'OWNED' }]);
      if (u.includes('/alerts/device/')) return okJson([openAlert('STALE1','D1')]);
      if (u.includes('/alerts/unacknowledged')) return okJson([openAlert('STALE1','D1')]);
      if (u.includes('/sync/status/')) return okJson({ allSynced:true, totalPending:0 });
      return okJson([]);
    };
    const { SV, handlers } = loadWithSocket(fetcher);
    handlers['alert.created'](openAlert('STALE1','D1'));
    await tick();
    handlers['alert.lifecycle.updated']({ alertId:'STALE1', lifecycleState:'CANCELLED_BY_OWNER', lifecycleUpdatedAt:'2026-01-01T00:02:00Z', caregiverAcknowledgedAt:null, alertType:'SOS' });
    await tick();
    await SV.fetchUnacknowledgedSos();
    assert.ok(!SV.state.sos.activeIds.has('STALE1'), 'stale unacknowledged response must not reactivate');
    assert.strictEqual(SV.state.alerts.find(a => String(a.id) === 'STALE1').lifecycleState, 'CANCELLED_BY_OWNER');
    await SV.refresh({ force:true });
    assert.ok(!SV.state.sos.activeIds.has('STALE1'), 'stale device-alert response must not reactivate');
    assert.strictEqual(SV.state.alerts.find(a => String(a.id) === 'STALE1').lifecycleState, 'CANCELLED_BY_OWNER');
  }

  // P2.2-11. Failed requests preserve the current server-confirmed state.
  {
    const env = makeEnv();
    env.ctx.fetch = async (url, opts) => {
      const u = String(url), m = (opts && opts.method) || 'GET';
      if (u.includes('/cancel')) return failJson(403, { message:'Only the device owner can cancel this SOS' });
      if (u.includes('/caregiver-ack')) return failJson(409, { message:'Invalid lifecycle transition' });
      if (u.includes('/devices')) return okJson([
        { deviceId:'D1', relationship:'OWNED' },
        { deviceId:'D2', relationship:'CAREGIVER', permissions:['sos'] }
      ]);
      return okJson([]);
    };
    vm.runInContext(fs.readFileSync(SV_PATH, 'utf8'), env.ctx, { filename:'sv-integration.js' });
    const SV = env.ctx.window.SV;
    SV.state.token = 'tok';
    SV.state.mode = 'api';
    const cancelRec = SV._test.mapAlert(openAlert('FAIL1','D1'));
    const ackRec = SV._test.mapAlert(openAlert('FAIL2','D2'));
    SV.state.alerts = [cancelRec, ackRec];
    SV.state.sos.activeIds.add('FAIL1');
    SV.state.sos.activeIds.add('FAIL2');
    await assert.rejects(SV.cancelAlert('FAIL1'));
    assert.ok(SV.state.sos.activeIds.has('FAIL1'));
    assert.ok(!/CANCELLED_BY_OWNER/.test(SV.state.alerts[0].lifecycleState));
    assert.match(String(SV.state.error), /not authorized/i);
    await assert.rejects(SV.ackCaregiver('FAIL2'));
    assert.ok(SV.state.sos.activeIds.has('FAIL2'));
    assert.strictEqual(SV.state.alerts[1].ack, 0);
    assert.strictEqual(SV.state.alerts[1].lifecycleState, 'OPEN');
  }

  // P2.2-12. Existing demo/API mode behavior remains functional.
  {
    const demo = loadSV();
    const SVdemo = demo.ctx.window.SV;
    assert.strictEqual(SVdemo.state.mode, 'demo');
    assert.strictEqual(typeof SVdemo.canCancelAlert, 'function');
    assert.strictEqual(typeof SVdemo.cancelAlert, 'function');
    assert.strictEqual(typeof SVdemo.api.post, 'function');
    const env = makeEnv();
    env.ctx.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return okJson([{ deviceId:'D1', relationship:'OWNED' }]);
      if (u.includes('/alerts/unacknowledged')) return okJson([openAlert('API1','D1')]);
      if (u.includes('/alerts/device/')) return okJson([openAlert('API1','D1')]);
      if (u.includes('/sync/status/')) return okJson({ allSynced:true, totalPending:0 });
      return okJson([]);
    };
    vm.runInContext(fs.readFileSync(SV_PATH, 'utf8'), env.ctx, { filename:'sv-integration.js' });
    const SV = env.ctx.window.SV;
    SV.setToken('tok');
    SV.state.mode = 'api';
    await SV.refresh({ force:true });
    const items = await SV.fetchUnacknowledgedSos();
    assert.strictEqual(SV.state.api, 'ok');
    assert.strictEqual(items.length, 1);
    assert.ok(SV.state.sos.activeIds.has('API1'));
  }

  // P2.3-E1. Repeating alarm must schedule a 5s loop and keep sounding while active.
  {
    let intervalFn = null, intervalMs = 0;
    const cleared = [];
    const envOptions = {
      setInterval: (fn, ms) => { intervalFn = fn; intervalMs = ms; return 77; },
      clearInterval: (id) => { cleared.push(id); }
    };
    const fetcher = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return okJson([{ deviceId:'D1', relationship:'OWNED' }]);
      if (u.includes('/alerts/device/')) return okJson([openAlert('REP1','D1')]);
      if (u.includes('/sync/status/')) return okJson({ allSynced:true, totalPending:0 });
      return okJson([]);
    };
    const { env, SV, handlers } = loadWithSocket(fetcher, envOptions);
    await SV.enableAudio();
    env.audioStats.starts = 0;
    handlers['alert.created'](openAlert('REP1','D1'));
    assert.strictEqual(intervalMs, 5000, 'alarm should repeat every 5 seconds');
    assert.strictEqual(env.audioStats.starts, 3, 'initial tone sequence should schedule three tones');
    intervalFn();
    assert.strictEqual(env.audioStats.starts, 6, 'repeat tick should play another tone sequence');
    handlers['alert.lifecycle.updated']({ alertId:'REP1', lifecycleState:'CANCELLED_BY_OWNER', lifecycleUpdatedAt:'2026-01-01T00:02:00Z', alertType:'SOS' });
    assert.ok(cleared.includes(77), 'terminal lifecycle should clear the repeat timer');
  }

  // P2.3-E2. Temporary mute stops the loop and suppresses tones until the mute expires.
  {
    const fetcher = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return okJson([{ deviceId:'D1', relationship:'OWNED' }]);
      if (u.includes('/alerts/device/')) return okJson([openAlert('MUTE1','D1'), openAlert('MUTE2','D1')]);
      if (u.includes('/sync/status/')) return okJson({ allSynced:true, totalPending:0 });
      return okJson([]);
    };
    const { env, SV, handlers } = loadWithSocket(fetcher);
    await SV.enableAudio();
    handlers['alert.created'](openAlert('MUTE1','D1'));
    assert.strictEqual(SV._test.audioState().timer, true, 'alarm should run before mute');
    env.audioStats.starts = 0;
    SV.muteAlarm();
    assert.strictEqual(SV._test.audioState().timer, false, 'mute should stop the repeat timer');
    assert.ok(SV._test.audioState().mutedUntil > Date.now(), 'mute should have a future expiry');
    handlers['alert.created'](openAlert('MUTE2','D1'));
    assert.strictEqual(env.audioStats.starts, 0, 'muted new SOS must not restart the alarm');
    assert.match(SV._test.renderSos().innerHTML, /temporarily muted/i);
  }

  // P2.3-E3. Autoplay restriction is surfaced and recovery requires a user-gesture unlock.
  {
    const env = makeEnv({ noAudioContext:true });
    vm.runInContext(fs.readFileSync(SV_PATH, 'utf8'), env.ctx, { filename:'sv-integration.js' });
    const SV = env.ctx.window.SV;
    SV.state.mode = 'api';
    const raw = openAlert('AUTO1','D1');
    SV.state.alerts = [SV._test.mapAlert(raw)];
    SV.state.sos.activeIds.add('AUTO1');
    const blocked = await SV.enableAudio();
    assert.strictEqual(blocked, false, 'missing AudioContext must not claim unlock success');
    assert.strictEqual(SV.state.sos.blocked, true, 'autoplay restriction should be surfaced');
    assert.strictEqual(SV.state.sos.audioUnlocked, false);
    assert.strictEqual(SV._test.audioState().timer, false);
    env.window.AudioContext = env.audioCtxClass;
    const unlocked = await SV.enableAudio();
    assert.strictEqual(unlocked, true, 'user gesture can unlock audio after a blocked attempt');
    assert.strictEqual(SV.state.sos.blocked, false);
    assert.strictEqual(SV.state.sos.audioUnlocked, true);
    assert.match(SV._test.renderSos().innerHTML, /Mute 1 min/i);
  }

  // P2.3-E4. Temporary mute must wake up and resume an active SOS alarm at expiry.
  {
    const timeouts = [];
    const clearedTimeouts = [];
    const envOptions = {
      setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return 91; },
      clearTimeout: (id) => { clearedTimeouts.push(id); }
    };
    const fetcher = async (url) => {
      const u = String(url);
      if (u.includes('/devices')) return okJson([{ deviceId:'D1', relationship:'OWNED' }]);
      if (u.includes('/alerts/device/')) return okJson([openAlert('MUTEWAKE1','D1')]);
      if (u.includes('/sync/status/')) return okJson({ allSynced:true, totalPending:0 });
      return okJson([]);
    };
    const { env, SV, handlers } = loadWithSocket(fetcher, envOptions);
    await SV.enableAudio();
    handlers['alert.created'](openAlert('MUTEWAKE1','D1'));
    env.audioStats.starts = 0;
    SV.muteAlarm(1000);
    assert.strictEqual(SV._test.audioState().timer, false, 'mute must stop the loop');
    const wakeups = timeouts.filter(function (t) { return t.ms === 1000; });
    assert.strictEqual(wakeups.length, 1, 'temporary mute must schedule a wake-up');
    SV.state.sos.mutedUntil = Date.now() - 1;
    wakeups[0].fn();
    assert.strictEqual(SV._test.audioState().timer, true, 'expired mute must resume the alarm');
    assert.strictEqual(env.audioStats.starts, 3, 'resumed alarm must play a tone sequence');
    assert.ok(SV.state.sos.activeIds.has('MUTEWAKE1'), 'mute must not clear the active SOS');
    assert.strictEqual(SV.state.sos.terminalStates.has('MUTEWAKE1'), false, 'mute must not mark terminal');
  }

  console.log('sv-sos tests: PASS');
  process.exit(0);
})().catch(e=>{ console.error(e); process.exit(1); });