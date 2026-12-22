// WebSocket på serversidan (RFC 6455), utan beroenden: handskakningen, ramarna in och ut, ping/pong och stängning.
// Bara det Tornet behöver: textmeddelanden in (JSON, med ett tak på storleken), text och binärt ut, ingen
// komprimering per meddelande (ögonblicksbilden skickas gzippad som binär ram i stället). En klient som inte hinner
// läsa (för mycket i kö ut) kopplas bort, så att en långsam förbindelse aldrig fyller serverns minne.
//
// Översikt:
// `accept(req, socket, head, o)` → `Conn` (`send(text)`, `sendBinary(buf)`, `close(kod, skäl)`, händelserna
// `message` och `close`); `o.maxIn` = största meddelandet in (byte), `o.maxOut` = största kön ut; `ipKey(ip)` =
// adressen som gränserna per IP räknar på
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
/** så många delar får ett meddelande ha (även en del på en byte kostar några hundra byte i minnet) */
const MAX_PARTS = 1000;

/** Adressen som gränserna räknar på: IPv4 som den är, IPv6 per /64 (en enda anslutning har ofta tusentals).
 * '::' skrivs ut först, annars hamnar värdens egna bitar bland de fyra första grupperna. @param {string} ip */
export function ipKey(ip) {
  if (!ip.includes(':')) return ip;
  const [a, b] = ip.split('::'), head = a ? a.split(':') : [], tail = b ? b.split(':') : [];
  if (b !== undefined) while (head.length + tail.length < 8) head.push('0');
  return head.concat(tail).slice(0, 4).map(g => g.toLowerCase().replace(/^0+(?=.)/, '')).join(':');
}

/** Bygg en ram (servern maskerar aldrig) @param {number} op @param {Buffer} data */
function frame(op, data) {
  const n = data.length;
  const head = n < 126 ? Buffer.alloc(2) : n < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
  head[0] = 0x80 | op;
  if (n < 126) head[1] = n;
  else if (n < 65536) { head[1] = 126; head.writeUInt16BE(n, 2); }
  else { head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([head, data]);
}

export class Conn extends EventEmitter {
  /** @param {import('node:net').Socket} socket @param {{ maxIn: number, maxOut: number }} o */
  constructor(socket, o) {
    super();
    this.socket = socket; this.o = o; this.open = true;
    /** @type {Buffer} */
    this.buf = Buffer.alloc(0);
    /** @type {Buffer[]} delarna av ett meddelande i flera ramar */
    this.parts = []; this.partOp = 0; this.partLen = 0;
    socket.setNoDelay(true);
    socket.on('data', d => this.onData(d));
    socket.on('close', () => this.gone());
    socket.on('error', () => this.gone());
  }
  /** @param {string} text */
  send(text) { this.write(frame(1, Buffer.from(text))); }
  /** @param {Buffer} data */
  sendBinary(data) { this.write(frame(2, data)); }
  /** @param {Buffer} f */
  write(f) {
    if (!this.open) return;
    if (this.socket.writableLength + f.length > this.o.maxOut) { this.close(1008, 'hinner inte läsa'); return; }
    this.socket.write(f);
  }
  /** @param {number} [code] @param {string} [why] */
  close(code = 1000, why = '') {
    if (!this.open) return;
    const r = Buffer.from(why.slice(0, 100)), b = Buffer.alloc(2 + r.length);
    b.writeUInt16BE(code, 0); r.copy(b, 2);
    this.socket.write(frame(8, b));
    this.socket.end();
    setTimeout(() => this.socket.destroy(), 2000).unref();
    this.gone();
  }
  gone() {
    if (!this.open) return;
    this.open = false;
    this.emit('close');
  }
  /** @param {Buffer} d */
  onData(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (this.open && this.buf.length >= 2) {
      const b0 = this.buf[0], b1 = this.buf[1], fin = b0 & 0x80, op = b0 & 0x0f, masked = b1 & 0x80;
      let len = b1 & 0x7f, off = 2;
      if (!masked) { this.close(1002, 'omaskerad ram'); return; }
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (this.buf.length < 10) return;
        const big = this.buf.readBigUInt64BE(2);
        if (big > BigInt(this.o.maxIn)) { this.close(1009, 'för stort'); return; }
        len = Number(big); off = 10;
      }
      if (len > this.o.maxIn || this.partLen + len > this.o.maxIn) { this.close(1009, 'för stort'); return; }
      if (this.buf.length < off + 4 + len) return;
      const mask = this.buf.subarray(off, off + 4), data = Buffer.from(this.buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
      this.buf = this.buf.subarray(off + 4 + len);
      if (op === 8) { this.close(1000); return; }
      if (op === 9) { this.write(frame(10, data)); continue; }
      if (op === 10) continue;
      if (op === 1 || op === 2) { this.parts = [data]; this.partOp = op; this.partLen = len; }
      else if (op === 0 && this.parts.length) {
        // (en tom del behöver inte sparas, och många små räknas – maxIn ser bara innehållets storlek)
        if (len) { this.parts.push(data); this.partLen += len; }
        if (this.parts.length > MAX_PARTS) { this.close(1009, 'för många delar'); return; }
      }
      else { this.close(1002, 'okänd ram'); return; }
      if (!fin) continue;
      const msg = Buffer.concat(this.parts), kind = this.partOp;
      this.parts = []; this.partLen = 0;
      if (kind !== 1) { this.close(1003, 'bara text'); return; }
      this.emit('message', msg.toString('utf8'));
    }
  }
}

/**
 * Ta emot en uppgradering till WebSocket. null = inte en giltig begäran (svaret 400 är redan skickat).
 * @param {import('node:http').IncomingMessage} req @param {import('node:net').Socket} socket @param {Buffer} head
 * @param {{ maxIn: number, maxOut: number }} o
 */
export function accept(req, socket, head, o) {
  const key = req.headers['sec-websocket-key'];
  if (String(req.headers.upgrade).toLowerCase() !== 'websocket' || typeof key !== 'string' || req.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return null;
  }
  const acceptKey = createHash('sha1').update(key + GUID).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey}\r\n\r\n`);
  const c = new Conn(socket, o);
  // (det som kom med huvudet läses först när den som tar emot har kopplat sina lyssnare: en ogiltig ram där stänger
  // anslutningen, och den som inte hör 'close' håller kvar den för alltid)
  if (head && head.length) queueMicrotask(() => c.onData(head));
  return c;
}
