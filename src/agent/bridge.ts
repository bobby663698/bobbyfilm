export type Source = "agent" | "editor" | "bridge";
export type BridgeMessage = {
  v: 1; id: string; ts: number; type: string;
  source: Source; rev: number; payload: Record<string, unknown>;
};
export type BridgeOptions = {
  url: string; token: string;
  onMessage: (m: BridgeMessage) => void;
  onStatus: (connected: boolean) => void;
};
type Handler = (m: BridgeMessage) => void;

export class BobbyBridge {
  private ws: WebSocket | null = null;
  private handlers = new Map<string, Handler[]>();
  private timer: number | null = null;
  private retry = 0;
  private rev = 0;
  private closed = false;
  constructor(private opt: BridgeOptions) {}

  connect(): void {
    this.closed = false;
    const ws = new WebSocket(`${this.opt.url}?token=${encodeURIComponent(this.opt.token)}`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.opt.onStatus(true);
      this.timer = window.setInterval(() => this.send("ping", "editor", {}), 5000);
    };
    ws.onmessage = (e: MessageEvent<string>) => {
      let m: BridgeMessage;
      try { m = JSON.parse(e.data) as BridgeMessage; } catch { return; }
      if (m.v !== 1) return;
      if (m.rev > this.rev) this.rev = m.rev;
      this.opt.onMessage(m);
      (this.handlers.get(m.type) || []).forEach(h => h(m));
    };
    ws.onclose = () => {
      if (this.timer !== null) { window.clearInterval(this.timer); this.timer = null; }
      this.opt.onStatus(false);
      if (this.closed) return;
      this.retry += 1;
      if (this.retry > 10) return;
      const wait = Math.min(8000, 500 * Math.pow(2, this.retry - 1));
      window.setTimeout(() => this.connect(), wait);
    };
    ws.onerror = () => ws.close();
  }

  on(type: string, h: Handler): () => void {
    const list = this.handlers.get(type) || [];
    list.push(h);
    this.handlers.set(type, list);
    return () => { this.handlers.set(type, list.filter(x => x !== h)); };
  }

  send(type: string, source: Source, payload: Record<string, unknown>, baseRev?: number): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    const m: BridgeMessage = {
      v: 1, id: crypto.randomUUID(), ts: Date.now(), type, source,
      rev: this.rev, payload: baseRev === undefined ? payload : { ...payload, base_rev: baseRev },
    };
    this.ws.send(JSON.stringify(m));
    return true;
  }

  get revision(): number { return this.rev; }
  close(): void { this.closed = true; this.ws?.close(); }
}

export function mountBridge(opt: BridgeOptions): BobbyBridge {
  const b = new BobbyBridge(opt);
  b.connect();
  b.on("file.changed", m => opt.onMessage(m));
  b.on("conflict", m => opt.onMessage(m));
  b.on("render.progress", m => opt.onMessage(m));
  return b;
}
