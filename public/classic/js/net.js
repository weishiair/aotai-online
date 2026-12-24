// v1.3 WebSocket 客户端：协议 2、断线凭据恢复、单活连接与致命错误停止重连。
import { MAP_VERSION } from '/shared/mountain.js';

export class Net {
  constructor() {
    this.ws = null;
    this.handlers = {};
    this.name = '';
    this.mode = 'trek';
    this.loadout = 'balanced';
    this.tool = 'poles';
    this.joined = false;
    this.everConnected = false;
    this.manualClose = false;
    this.retryTimer = null;
    this.retryCount = 0;
    this.resumeToken = null;
    this.fatal = null;
  }
  on(type, fn) { (this.handlers[type] ??= []).push(fn); return this; }
  emit(type, data) { for (const fn of this.handlers[type] || []) { try { fn(data); } catch (e) { console.error(e); } } }
  connect({ name, loadout = 'balanced', mode = 'trek', tool = 'poles', resumeToken = null }) {
    this.name = name; this.mode = mode; this.tool = tool; this.loadout = loadout;
    this.manualClose = false; this.fatal = null; this.retryCount = 0;
    if (resumeToken) this.resumeToken = resumeToken;
    this._clearSocket();
    this.open();
  }
  resume({ mode = this.mode, token = this.resumeToken } = {}) {
    if (!token) return false;
    this.mode = mode; this.resumeToken = token; this.manualClose = false; this.fatal = null; this.retryCount = 0;
    this._clearSocket();
    this.open();
    return true;
  }
  _clearSocket() {
    clearTimeout(this.retryTimer); this.retryTimer = null;
    const old = this.ws;
    this.ws = null;
    if (old) {
      old.onopen = null; old.onmessage = null; old.onclose = null; old.onerror = null;
      try { old.close(); } catch {}
    }
    this.joined = false;
  }
  open() {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
    let ws;
    try { ws = new WebSocket(url); } catch {
      this.emit('down', { never: !this.everConnected });
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.everConnected = true;
      this.retryCount = 0;
      if (this.resumeToken) ws.send(JSON.stringify({ t: 'resume', protocol: 2, mode: this.mode, token: this.resumeToken }));
      else ws.send(JSON.stringify({ t: 'join', protocol: 2, map: MAP_VERSION, mode: this.mode, tool: this.tool, name: this.name, loadout: this.loadout }));
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      // The generic dispatch below also delivers init. Build the room and avatars once.
      if (msg.t === 'init') { this.joined = true; if (msg.resumeToken) this.resumeToken = msg.resumeToken; }
      if (msg.t === 'err' && ['upgrade_required', 'map_mismatch', 'resume_expired', 'superseded', 'invalid_mode'].includes(msg.code)) {
        this.fatal = msg;
        this.manualClose = true;
        this.joined = false;
        this.emit('fatal', msg);
      }
      if (!this.manualClose) this.emit(msg.t, msg);
      this.emit('*', msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      const wasJoined = this.joined;
      this.joined = false;
      this.ws = null;
      this.emit('down', { wasJoined, never: !this.everConnected, fatal: this.fatal });
      if (!this.manualClose && this.everConnected && !this.fatal) {
        this.retryCount++;
        const delay = Math.min(8000, 1500 + this.retryCount * 750);
        this.retryTimer = setTimeout(() => { if (this.ws === null && !this.manualClose) this.open(); }, delay);
      }
    };
    ws.onerror = () => { /* onclose 会跟随触发 */ };
  }
  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) { this.ws.send(JSON.stringify(obj)); return true; }
    return false;
  }
  close() {
    this.manualClose = true;
    clearTimeout(this.retryTimer); this.retryTimer = null;
    this._clearSocket();
    this.resumeToken = null;
    this.fatal = null;
  }
}
