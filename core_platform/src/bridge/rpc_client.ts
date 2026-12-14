import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

export class RpcError extends Error {
  static readonly CODE_QUEUE_FULL = -32000;
  static readonly CODE_TIMEOUT = -32001;
  static readonly CODE_CLOSED = -32002;

  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout | null;
}

interface OutboundMessage {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: unknown;
}

export type NotificationHandler<T = Record<string, unknown>> = (
  params: T
) => void;

export interface ConnectOptions {
  token?: string;
}

export class JsonRpcWebSocketClient extends EventEmitter {
  static readonly QUEUE_CAP = 1000;
  static readonly MAX_RETRIES = 10;

  onConnect: (() => void) | null = null;
  onDisconnect: ((reason: string) => void) | null = null;

  private url = '';
  private token?: string;
  private ws: WebSocket | null = null;
  private isOpen = false;
  private closedByUser = false;
  private nextId = 1;
  private attempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private openResolve: (() => void) | null = null;
  private readonly pending = new Map<number, PendingCall>();
  private readonly outbox: OutboundMessage[] = [];
  private readonly handlers = new Map<string, Set<NotificationHandler>>();

  connect(url: string, options: ConnectOptions = {}): Promise<void> {
    this.url = url;
    this.token = options.token;
    this.closedByUser = false;
    this.attempts = 0;
    this._teardownSocket();
    return new Promise<void>(resolve => {
      this.openResolve = resolve;
      this._open();
    });
  }

  isConnected(): boolean {
    return this.isOpen;
  }

  close(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this._failAllPending(new RpcError(RpcError.CODE_CLOSED, 'client closed'));
    this.outbox.length = 0;
    const ws = this.ws;
    this.ws = null;
    this.isOpen = false;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      setTimeout(() => {
        try {
          ws.terminate();
        } catch {
          /* ignore */
        }
      }, 250).unref?.();
    }
    this._resolveOpen();
  }

  request(method: string, params?: unknown, timeoutMs = 10000): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      if (this.closedByUser) {
        reject(new RpcError(RpcError.CODE_CLOSED, 'client closed'));
        return;
      }
      const id = this.nextId++;
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(
                new RpcError(
                  RpcError.CODE_TIMEOUT,
                  `request timed out after ${timeoutMs} ms: ${method}`
                )
              );
            }, timeoutMs)
          : null;
      timer?.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      const message: OutboundMessage = { jsonrpc: '2.0', id, method, params };
      if (this.isOpen) {
        this._sendRaw(message);
      } else {
        if (this.outbox.length >= JsonRpcWebSocketClient.QUEUE_CAP) {
          if (timer) clearTimeout(timer);
          this.pending.delete(id);
          reject(
            new RpcError(
              RpcError.CODE_QUEUE_FULL,
              `outbound queue is full (cap ${JsonRpcWebSocketClient.QUEUE_CAP})`
            )
          );
          return;
        }
        this.outbox.push(message);
      }
    });
  }

  onEvent<T = Record<string, unknown>>(
    method: string,
    cb: NotificationHandler<T>
  ): () => void {
    let set = this.handlers.get(method);
    if (!set) {
      set = new Set();
      this.handlers.set(method, set);
    }
    set.add(cb as NotificationHandler);
    return () => {
      const current = this.handlers.get(method);
      if (!current) return;
      current.delete(cb as NotificationHandler);
      if (current.size === 0) this.handlers.delete(method);
    };
  }

  private _resolveOpen(): void {
    const r = this.openResolve;
    this.openResolve = null;
    r?.();
  }

  private _teardownSocket(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    this.isOpen = false;
    if (ws) {
      ws.removeAllListeners();
      // terminate() on a CONNECTING socket emits 'error'; with all listeners
      // removed that would crash the process, so keep a no-op handler.
      ws.on('error', () => {});
      try {
        ws.terminate();
      } catch {
        /* ignore */
      }
    }
  }

  private _open(): void {
    if (this.closedByUser) {
      this._resolveOpen();
      return;
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this._resolveOpen();
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.on('open', () => {
      if (this.ws !== ws) return;
      this.isOpen = true;
      this.attempts = 0;
      if (typeof this.token === 'string') {
        this._sendText(JSON.stringify({ type: 'auth', token: this.token }));
      }
      this._flush();
      this.onConnect?.();
      this.emit('connect');
      this._resolveOpen();
    });
    ws.on('message', (data, isBinary) => {
      if (this.ws !== ws) return;
      this._onMessage(data as WebSocket.RawData, Boolean(isBinary));
    });
    ws.on('close', code => {
      if (this.ws !== ws) return;
      this._onSocketDown(`socket closed (${code})`);
    });
    ws.on('error', (err: Error) => {
      if (this.ws !== ws) return;
      this._onSocketDown(`socket error: ${err.message}`);
    });
  }

  private _onSocketDown(reason: string): void {
    const hadOpen = this.isOpen;
    this.isOpen = false;
    this.ws = null;
    this._failAllPending(
      new RpcError(RpcError.CODE_CLOSED, `connection lost: ${reason}`)
    );
    if (hadOpen) {
      this.onDisconnect?.(reason);
      this.emit('disconnect', reason);
    }
    this._scheduleReconnect();
  }

  private _scheduleReconnect(): void {
    if (this.closedByUser) return;
    if (this.attempts >= JsonRpcWebSocketClient.MAX_RETRIES) {
      this.emit('dead');
      this._resolveOpen();
      return;
    }
    const delay = Math.min(1000 * 2 ** this.attempts, 30000);
    this.attempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._open();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private _sendText(text: string): void {
    try {
      this.ws?.send(text);
    } catch {
      /* socket dying */
    }
  }

  private _sendRaw(message: OutboundMessage): void {
    this._sendText(JSON.stringify(message));
  }

  private _flush(): void {
    while (this.isOpen && this.outbox.length > 0) {
      const message = this.outbox.shift()!;
      this._sendRaw(message);
    }
  }

  private _failAllPending(err: Error): void {
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  private _onMessage(data: WebSocket.RawData, isBinary: boolean): void {
    if (isBinary) {
      this._onBinaryFrame(data);
      return;
    }
    let msg: unknown;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (msg === null || typeof msg !== 'object') return;
    const record = msg as Record<string, unknown>;
    if (typeof record['id'] === 'number' || typeof record['id'] === 'string') {
      const pending = this.pending.get(record['id'] as number);
      if (!pending) return;
      this.pending.delete(record['id'] as number);
      if (pending.timer) clearTimeout(pending.timer);
      const errorShape = record['error'];
      if (errorShape !== null && typeof errorShape === 'object') {
        const err = errorShape as Record<string, unknown>;
        pending.reject(
          new RpcError(
            Number(err['code']) || -32000,
            String(err['message'] ?? 'rpc error'),
            err['data']
          )
        );
      } else {
        pending.resolve(record['result']);
      }
    } else if (typeof record['method'] === 'string') {
      this._dispatch(
        record['method'] as string,
        record['params'] as Record<string, unknown>
      );
    }
  }

  private _onBinaryFrame(data: WebSocket.RawData): void {
    let buf: Buffer;
    if (Array.isArray(data)) buf = Buffer.concat(data);
    else if (Buffer.isBuffer(data)) buf = data;
    else buf = Buffer.from(data as ArrayBuffer);
    const nl = buf.indexOf(10);
    if (nl < 0) return;
    let header: Record<string, unknown>;
    try {
      header = JSON.parse(buf.subarray(0, nl).toString('utf8'));
    } catch {
      return;
    }
    if (typeof header['method'] !== 'string') return;
    const payload = buf.subarray(nl + 1).toString('base64');
    this._dispatch(header['method'] as string, {
      ...((header['params'] as Record<string, unknown>) ?? {}),
      base64: true,
      data: Buffer.from(payload, 'base64'),
    });
  }

  private _dispatch(
    method: string,
    params: Record<string, unknown>
  ): void {
    const set = this.handlers.get(method);
    if (!set) return;
    for (const cb of [...set]) {
      try {
        cb(params);
      } catch {
        /* handler errors must not kill the client */
      }
    }
  }
}
