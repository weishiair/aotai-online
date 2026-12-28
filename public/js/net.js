// Room membership starts at a compatible init packet. A successful socket
// upgrade alone cannot establish a game, and cannot be resumed without a token.
import { PROTOCOL, RULES_VERSION } from '/shared/catalog.js';
import { MAP_VERSION } from '/shared/mountain.js';

const HANDSHAKE_MS = 9000, IDLE_MS = 16000;
const FINAL_ERRORS = new Set(['upgrade_required','map_mismatch','resume_expired','superseded','invalid_mode']);

export class Net {
  constructor() {
    this.ws=null;
    this.handlers=Object.create(null);
    this.name=''; this.mode='trek'; this.loadout='balanced'; this.tool='poles';
    this.joined=false; this.manualClose=false;
    this.retryTimer=null; this.retryCount=0; this.watch=null;
    this.resumeToken=null; this.fatal=null;
  }
  on(type,fn) { (this.handlers[type] ??= []).push(fn); return this; }
  emit(type,data) {
    for (const fn of this.handlers[type] || []) {
      try { fn(data); } catch (e) { console.error(e); }
    }
  }
  connect({name,loadout='balanced',mode='trek',tool='poles',resumeToken=null}) {
    this.close();
    Object.assign(this,{name,loadout,mode,tool,resumeToken,manualClose:false,retryCount:0});
    this.open();
  }
  resume({mode=this.mode,token=this.resumeToken}={}) {
    if (!token) return false;
    this.connect({name:this.name,mode,resumeToken:token});
    return true;
  }
  _clearSocket() {
    clearTimeout(this.retryTimer); this.retryTimer=null;
    clearTimeout(this.watch); this.watch=null;
    const old=this.ws;
    this.ws=null; this.joined=false;
    if (old) {
      old.onopen=old.onmessage=old.onclose=old.onerror=null;
      try { old.close(); } catch {}
    }
  }
  _lost(ws,reason) {
    if (this.ws!==ws || this.manualClose || this.fatal) return;
    const wasJoined=this.joined;
    this._clearSocket();
    const retry=!!this.resumeToken;
    if (retry) {
      const delay=Math.min(8000,1500+750*++this.retryCount);
      this.retryTimer=setTimeout(()=>{
        if (!this.ws && !this.manualClose && !this.fatal) this.open();
      },delay);
    }
    this.emit('down',{wasJoined,retry,reason,attempt:this.retryCount});
  }
  _stop(msg) {
    this.fatal=msg; this.manualClose=true;
    this._clearSocket();
    this.emit('fatal',msg);
  }
  open() {
    const configured = window.AOTAI_SERVER || new URLSearchParams(location.search).get('server') || '';
    let url;
    try {
      const target = new URL(configured || location.href, location.href);
      if (target.protocol === 'http:') target.protocol = 'ws:';
      else if (target.protocol === 'https:') target.protocol = 'wss:';
      if (!['ws:', 'wss:'].includes(target.protocol)) throw Error('invalid websocket endpoint');
      target.search = '';
      target.hash = '';
      url = target.toString().replace(/\/$/, '');
    } catch {
      this._stop({code:'invalid_endpoint',msg:'联机服务地址无效，请检查本地客户端启动参数。'});
      return;
    }
    let ws;
    try { ws=new WebSocket(url); } catch { this._lost(null,'open'); return; }
    this.ws=ws;
    let lastReceived=performance.now();
    const check=()=>{
      if (this.ws!==ws) return;
      if (!this.joined) { this._lost(ws,'handshake'); return; }
      const remaining=IDLE_MS-(performance.now()-lastReceived);
      if (remaining<=0) { this._lost(ws,'idle'); return; }
      this.watch=setTimeout(check,remaining);
    };
    this.watch=setTimeout(check,HANDSHAKE_MS);
    ws.onopen=()=>{
      if(this.ws!==ws) return;
      const hello={rulesVersion:RULES_VERSION,protocol:PROTOCOL,map:MAP_VERSION,mode:this.mode};
      this.send(this.resumeToken ? {...hello,t:'resume',token:this.resumeToken}
        : {...hello,t:'join',tool:this.tool,name:this.name,loadout:this.loadout});
    };
    ws.onmessage=ev=>{
      if(this.ws!==ws) return;
      let msg;
      try { msg=JSON.parse(ev.data); } catch { return; }
      if(!msg || typeof msg.t!=='string') return;
      lastReceived=performance.now();
      if(msg.t==='err' && (FINAL_ERRORS.has(msg.code) || !this.joined)) { this._stop(msg); return; }
      if(msg.t==='init') {
        if (this.joined) return;
        if(!msg.state || msg.protocol!==PROTOCOL || msg.map!==MAP_VERSION || msg.rulesVersion!==RULES_VERSION) {
          this._stop({code:'map_mismatch',msg:'连接的服务版本不兼容，请打开 v1.4 服务端显示的网址。'});
          return;
        }
        this.joined=true; this.retryCount=0;
        if(msg.resumeToken) this.resumeToken=msg.resumeToken;
      }
      if (!this.joined) return;
      this.emit(msg.t,msg);
      this.emit('*',msg);
    };
    ws.onclose=()=>this._lost(ws,'closed');
    ws.onerror=()=>{}; // onclose follows a failed connection.
  }
  send(obj) {
    if(!this.ws || this.ws.readyState!==WebSocket.OPEN) return false;
    if(!this.joined && !['join','resume'].includes(obj.t)) return false;
    try { this.ws.send(JSON.stringify(obj)); return true; }
    catch { this._lost(this.ws,'send'); return false; }
  }
  close() {
    this.manualClose=true;
    this._clearSocket();
    this.resumeToken=null; this.fatal=null;
  }
}
