// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Signaling (WebSocket) -> CPace pairing -> WebRTC. The server only ever sees
// public shares, tags, and MACed SDP/ICE; the pairing code never leaves the peers.
import { CpaceHandshake } from '@hawserdesk/protocol/cpace';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export type Role = 'host' | 'helper';
export type InputMsg =
  | { k: 'move'; x: number; y: number }
  | { k: 'button'; b: number; down: boolean }
  | { k: 'wheel'; dx: number; dy: number }
  | { k: 'key'; key: string; down: boolean }
  | { k: 'text'; text: string };
export type Quality = 'auto' | 'sharp' | 'smooth';
export interface Stats { path: 'direct' | 'relay'; rttMs: number | null; fps: number | null; }
export interface Events {
  status(text: string): void;
  online?(): void;
  /** Host only. Resolve null to decline, otherwise the screen to share after pairing. */
  incoming?(name: string): Promise<MediaStream | null>;
  connected(peerName: string): void;
  video?(stream: MediaStream): void;
  chat(text: string): void;
  clipboard(text: string): void;
  /** Host only: the helper started or stopped recording. */
  recording?(on: boolean): void;
  /** Host only: validated by the Rust side, delivered only while control is on. */
  input?(event: InputMsg): void;
  /** Helper only: the host switched control on or off. */
  control?(on: boolean): void;
  file(name: string, data: Blob): void;
  progress(text: string): void;
  ended(reason: string): void;
}
export interface Options { server: string; code: string; name: string; hostId: string; allowFiles?: boolean; token?: string | null; }

export const MAX_FILE = 256 * 1024 * 1024;
const CHUNK = 16 * 1024;

export function wsUrl(server: string): string {
  const u = new URL(server);
  u.protocol = u.protocol === 'https:' || u.protocol === 'wss:' ? 'wss:' : 'ws:';
  u.pathname = u.pathname.replace(/\/+$/, '').replace(/\/ws$/, '') + '/ws';
  return u.toString();
}

export class Session {
  private ws: WebSocket;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  // Input has its own channel so file chunks can't queue ahead of it.
  private inputDc: RTCDataChannel | null = null;
  private controlOn = false;
  private restarted = false;
  private cpace: CpaceHandshake | null = null;
  private key: Uint8Array | null = null;
  private verified = false;
  private sid = '';
  private peerName = '';
  private stream: MediaStream | null = null;
  private queue: Promise<void> = Promise.resolve();
  private timers: ReturnType<typeof setTimeout>[] = [];
  private pendingIce: RTCIceCandidateInit[] = [];
  private inbound: { name: string; size: number; got: number; parts: ArrayBuffer[] } | null = null;
  private sending = false;
  private done = false;

  constructor(private role: Role, private opts: Options, private ev: Events) {
    ev.status('Connecting to server…');
    this.ws = new WebSocket(wsUrl(opts.server));
    this.ws.onopen = () => this.tx({ type: 'hello', role, id: role === 'host' ? opts.hostId : undefined, name: opts.name, version: '0.1.5', token: opts.token || undefined });
    // Serialised: CPace and SDP steps must not interleave.
    this.ws.onmessage = e => { this.queue = this.queue.then(() => this.handle(JSON.parse(String(e.data)))).catch(err => this.fail(err)); };
    this.ws.onclose = () => { if (!this.done && !this.verified) this.finish('Could not reach the server, or it closed the connection.'); };
    this.timers.push(setInterval(() => this.tx({ type: 'ping' }), 20000));
    this.timers.push(setTimeout(() => { if (!this.sid && role === 'helper') this.finish('Server did not respond.'); }, 15000));
  }

  private tx(msg: object): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
  private signal(payload: object): void { this.tx({ type: 'signal', sid: this.sid, payload }); }
  private mac(from: Role, body: string): string { return bytesToHex(hmac(sha256, this.key!, utf8ToBytes(`${from}|${body}`))); }
  private rtc(data: object): void {
    const body = JSON.stringify(data);
    this.signal({ kind: 'rtc', body, mac: this.mac(this.role, body) });
  }
  private fail(err: unknown): void { this.finish(err instanceof Error ? err.message : String(err)); }

  private async handle(m: any): Promise<void> {
    if (this.done) return;
    switch (m.type) {
      case 'welcome':
        if (this.role === 'host') { this.ev.status('Waiting for someone to connect'); this.ev.online?.(); }
        else { this.ev.status('Calling…'); this.tx({ type: 'call', to: this.opts.hostId }); }
        break;
      case 'incoming': {
        this.sid = m.sid;
        // Not awaited, so a hang-up while the prompt is open is still processed.
        void this.ev.incoming!(m.name).then(stream => {
          if (this.done || this.sid !== m.sid) { stream?.getTracks().forEach(t => t.stop()); return; }
          if (!stream) { this.tx({ type: 'reject', sid: this.sid }); this.finish('You declined the request.'); return; }
          this.stream = stream;
          const first = stream.getVideoTracks()[0];
          first?.addEventListener('ended', () => { if (this.stream?.getVideoTracks()[0] === first) this.close('Screen sharing stopped'); });
          this.tx({ type: 'accept', sid: this.sid });
        }).catch(err => this.fail(err));
        break;
      }
      case 'ringing': this.sid = m.sid; this.ev.status('Waiting for them to allow you…'); break;
      case 'accepted':
        this.peerName = m.name;
        this.ev.status('Checking pairing code…');
        this.timers.push(setTimeout(() => { if (!this.dc || this.dc.readyState !== 'open') this.close('Timed out establishing the connection'); }, 30000));
        this.cpace = new CpaceHandshake(this.opts.code, this.sid, this.role === 'helper' ? 'initiator' : 'responder');
        this.signal({ kind: 'cpace_share', share: this.cpace.publicShareHex() });
        break;
      case 'signal': await this.onSignal(m.payload); break;
      case 'ice': await this.setup(m.config); break;
      case 'rejected': this.finish(m.reason); break;
      case 'bye': this.finish(m.reason === 'peer_disconnected' ? 'The other side disconnected.' : m.reason); break;
      case 'error': this.finish(m.message); break;
    }
  }

  private async onSignal(p: any): Promise<void> {
    if (p.kind === 'cpace_share') {
      this.cpace!.finish(p.share);
      this.key = this.cpace!.sharedKey();
      this.signal({ kind: 'cpace_confirm', tag: this.cpace!.localConfirmationTagHex() });
    } else if (p.kind === 'cpace_confirm') {
      if (!this.cpace!.verifyPeerTag(p.tag)) { this.close('Wrong pairing code'); return; }
      this.verified = true;
      this.ev.status('Code verified. Connecting…');
      this.tx({ type: 'get_ice', sid: this.sid });
    } else if (p.kind === 'rtc') {
      // MAC check stops a hostile server swapping DTLS fingerprints.
      const peer: Role = this.role === 'host' ? 'helper' : 'host';
      if (!this.verified || p.mac !== this.mac(peer, p.body)) { this.close('Rejected tampered connection data'); return; }
      const data = JSON.parse(p.body);
      this.rtcQueue.push(data);
      await this.drain();
    }
  }

  private rtcQueue: any[] = [];
  private async drain(): Promise<void> {
    while (this.pc && this.rtcQueue.length) {
      const data = this.rtcQueue.shift();
      if (data.description) {
        await this.pc.setRemoteDescription(data.description);
        for (const c of this.pendingIce.splice(0)) await this.pc.addIceCandidate(c);
        if (data.description.type === 'offer') {
          await this.pc.setLocalDescription();
          this.rtc({ description: this.pc.localDescription });
        }
      } else if (data.candidate) {
        if (this.pc.remoteDescription) await this.pc.addIceCandidate(data.candidate);
        else this.pendingIce.push(data.candidate);
      }
    }
  }

  private async setup(config: { stun: string[]; turn: RTCIceServer[] }): Promise<void> {
    if (this.pc) return;
    const pc = this.pc = new RTCPeerConnection({ iceServers: [{ urls: config.stun }, ...config.turn] });
    pc.onicecandidate = e => { if (e.candidate) this.rtc({ candidate: e.candidate }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState !== 'failed') return;
      const give = () => this.close('Peer connection failed. A TURN relay may be needed.');
      if (this.role === 'helper') { this.timers.push(setTimeout(() => { if (pc.connectionState !== 'connected') give(); }, 15000)); return; }
      if (this.restarted) { give(); return; }
      // One ICE restart, e.g. after the network changed under us.
      this.restarted = true;
      this.queue = this.queue.then(async () => {
        pc.restartIce();
        await pc.setLocalDescription();
        this.rtc({ description: pc.localDescription });
      }).catch(err => this.fail(err));
    };
    pc.ontrack = e => this.ev.video?.(e.streams[0]);
    if (this.role === 'host') {
      this.stream!.getTracks().forEach(t => pc.addTrack(t, this.stream!));
      this.wire(pc.createDataChannel('ctl'));
      this.wireInput(pc.createDataChannel('input'));
      await pc.setLocalDescription();
      this.rtc({ description: pc.localDescription });
    } else {
      pc.ondatachannel = e => e.channel.label === 'input' ? this.wireInput(e.channel) : this.wire(e.channel);
    }
    await this.drain();
  }

  private wire(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.onopen = () => this.ev.connected(this.peerName);
    dc.onclose = () => this.close('Connection closed');
    dc.onmessage = e => this.onData(e.data);
  }

  private wireInput(dc: RTCDataChannel): void {
    this.inputDc = dc;
    if (this.role !== 'host') return;
    dc.onmessage = e => {
      if (!this.controlOn) return;
      try { this.ev.input?.(JSON.parse(e.data)); } catch { /* ignore malformed input */ }
    };
  }

  private onData(data: string | ArrayBuffer): void {
    const f = this.inbound;
    if (typeof data !== 'string') {
      if (!f) return;
      f.got += data.byteLength;
      if (f.got > f.size) { this.close('File transfer exceeded its declared size'); return; }
      f.parts.push(data);
    } else {
      const m = JSON.parse(data);
      if (m.t === 'chat') { this.ev.chat(String(m.text).slice(0, 2000)); return; }
      if (m.t === 'clip') { this.ev.clipboard(String(m.text).slice(0, 100_000)); return; }
      if (m.t === 'rec' && this.role === 'host') { this.ev.recording?.(m.on === true); return; }
      if (m.t === 'control' && this.role === 'helper') { this.ev.control?.(m.on === true); return; }
      if (m.t === 'quality' && this.role === 'host') { void this.setQuality(m.q).catch(() => {}); return; }
      if (m.t !== 'file') return;
      if (this.opts.allowFiles === false || !(m.size >= 0 && m.size <= MAX_FILE)) { this.inbound = null; return; }
      this.inbound = { name: String(m.name).replace(/[\\/\x00-\x1f]/g, '_').slice(0, 200), size: m.size, got: 0, parts: [] };
    }
    const cur = this.inbound!;
    this.ev.progress(`Receiving ${cur.name}: ${cur.size ? Math.floor(cur.got / cur.size * 100) : 100}%`);
    if (cur.got === cur.size) {
      this.inbound = null;
      this.ev.progress('');
      this.ev.file(cur.name, new Blob(cur.parts));
    }
  }

  chat(text: string): boolean {
    if (this.dc?.readyState !== 'open') return false;
    this.dc.send(JSON.stringify({ t: 'chat', text }));
    return true;
  }

  private send(msg: object): boolean {
    if (this.dc?.readyState !== 'open') return false;
    this.dc.send(JSON.stringify(msg));
    return true;
  }
  sendClipboard(text: string): boolean { return text.length <= 100_000 && this.send({ t: 'clip', text }); }
  announceRecording(on: boolean): void { this.send({ t: 'rec', on }); }
  requestQuality(q: Quality): void { this.send({ t: 'quality', q }); }
  /** Host: switch remote control on or off and tell the helper. */
  setControl(on: boolean): void { this.controlOn = on; this.send({ t: 'control', on }); }

  sendInput(event: InputMsg): void {
    const dc = this.inputDc;
    // Stale pointer positions are worthless; drop them when backed up.
    if (dc?.readyState !== 'open' || (event.k === 'move' && dc.bufferedAmount > 16_384)) return;
    dc.send(JSON.stringify(event));
  }

  private async setQuality(q: Quality): Promise<void> {
    const sender = this.pc?.getSenders().find(s => s.track?.kind === 'video');
    if (!sender) return;
    const params = sender.getParameters();
    const enc = params.encodings?.[0];
    if (enc) enc.maxBitrate = q === 'sharp' ? 12_000_000 : q === 'smooth' ? 6_000_000 : undefined;
    params.degradationPreference = q === 'sharp' ? 'maintain-resolution' : q === 'smooth' ? 'maintain-framerate' : 'balanced';
    await sender.setParameters(params);
    await sender.track!.applyConstraints({ frameRate: q === 'smooth' ? 60 : 30 });
  }

  /** Host: share a different screen without reconnecting. */
  async replaceScreen(stream: MediaStream): Promise<void> {
    const track = stream.getVideoTracks()[0];
    const sender = this.pc?.getSenders().find(s => s.track?.kind === 'video');
    if (!sender || !track) { stream.getTracks().forEach(t => t.stop()); return; }
    await sender.replaceTrack(track);
    // Keep the original sound track: only the picture changes.
    const sound = this.stream?.getAudioTracks() ?? [];
    this.stream?.getVideoTracks().forEach(t => t.stop());
    stream.getAudioTracks().forEach(t => t.stop());
    this.stream = new MediaStream([track, ...sound]);
    track.addEventListener('ended', () => { if (this.stream?.getVideoTracks()[0] === track) this.close('Screen sharing stopped'); });
  }

  async sendFile(file: File): Promise<void> {
    const dc = this.dc;
    if (dc?.readyState !== 'open') throw new Error('Not connected');
    if (file.size > MAX_FILE) throw new Error('Files are limited to 256 MB');
    if (this.sending) throw new Error('Wait for the current file to finish');
    this.sending = true;
    try {
      dc.send(JSON.stringify({ t: 'file', name: file.name, size: file.size }));
      for (let off = 0; off < file.size; off += CHUNK) {
        while (dc.bufferedAmount > 1 << 20 && dc.readyState === 'open') await new Promise(r => setTimeout(r, 20));
        const chunk = await file.slice(off, off + CHUNK).arrayBuffer();
        if (dc.readyState !== 'open') throw new Error('Disconnected during transfer');
        dc.send(chunk);
        this.ev.progress(`Sending ${file.name}: ${Math.floor((off + chunk.byteLength) / file.size * 100)}%`);
      }
    } finally {
      this.sending = false;
      this.ev.progress('');
    }
  }

  async stats(): Promise<Stats | null> {
    if (!this.pc) return null;
    const all = await this.pc.getStats();
    let pair: any, fps: number | null = null;
    all.forEach((r: any) => {
      if (r.type === 'transport' && r.selectedCandidatePairId) pair = all.get(r.selectedCandidatePairId);
      if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair ??= r;
      if ((r.type === 'inbound-rtp' || r.type === 'outbound-rtp') && r.kind === 'video') fps = r.framesPerSecond ?? null;
    });
    if (!pair) return null;
    const relay = [pair.localCandidateId, pair.remoteCandidateId].some(id => (all.get(id) as any)?.candidateType === 'relay');
    return { path: relay ? 'relay' : 'direct', rttMs: pair.currentRoundTripTime == null ? null : Math.round(pair.currentRoundTripTime * 1000), fps };
  }

  close(reason = 'Session ended'): void {
    if (this.sid) this.tx({ type: 'bye', sid: this.sid, reason });
    this.finish(reason);
  }

  private finish(reason: string): void {
    if (this.done) return;
    this.done = true;
    this.timers.forEach(clearTimeout);
    this.stream?.getTracks().forEach(t => t.stop());
    this.dc?.close();
    this.pc?.close();
    this.ws.close();
    this.cpace?.wipe();
    this.ev.ended(reason);
  }
}
