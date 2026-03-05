type WsRequest = {
  requestId: string
  object?: string | null
  message: string
  params: unknown[]
}

type WsResponse = {
  requestId?: string
  success?: boolean
  response?: unknown
  [key: string]: unknown
}

type PendingRequest = {
  resolve: (value: unknown) => void
  reject: (reason?: unknown) => void
  timer: number | undefined
}

export interface WsConnectionOptions {
  url: string
  timeoutMs?: number
}

export class LightroomWsClient {
  private ws: WebSocket | null = null
  private readonly url: string
  private readonly timeoutMs: number
  private readonly pending = new Map<string, PendingRequest>()

  constructor(options: WsConnectionOptions) {
    this.url = options.url
    this.timeoutMs = options.timeoutMs ?? 20000
  }

  connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve()
    }

    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url)

      const handleOpen = () => {
        this.ws = socket
        resolve()
      }

      const handleError = () => {
        reject(new Error('WebSocket 연결에 실패했습니다.'))
      }

      socket.addEventListener('open', handleOpen, { once: true })
      socket.addEventListener('error', handleError, { once: true })
      socket.addEventListener('message', (event) => this.handleMessage(event.data))
      socket.addEventListener('close', () => this.handleDisconnect())
    })
  }

  disconnect(): void {
    if (!this.ws) {
      return
    }
    this.ws.close()
    this.ws = null
    this.rejectAllPending('연결이 종료되었습니다.')
  }

  async register(
    appName: string,
    appVersion: string,
    clientGuid?: string | null,
  ): Promise<unknown> {
    const params: string[] = [appName, appVersion]
    if (clientGuid) {
      params.push(clientGuid)
    }
    return this.call('register', params, null)
  }

  call(message: string, params: unknown[] = [], object?: string | null): Promise<unknown> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('WebSocket이 연결되어 있지 않습니다.'))
    }

    const requestId = crypto.randomUUID()
    const payload: WsRequest = {
      requestId,
      message,
      params,
    }

    if (object !== undefined) {
      payload.object = object
    }

    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(requestId)
        reject(new Error(`요청 시간 초과: ${message}`))
      }, this.timeoutMs)

      this.pending.set(requestId, { resolve, reject, timer })

      try {
        this.ws?.send(JSON.stringify(payload))
      } catch (error) {
        window.clearTimeout(timer)
        this.pending.delete(requestId)
        reject(error)
      }
    })
  }

  private handleMessage(rawData: unknown): void {
    let parsed: WsResponse
    try {
      parsed = JSON.parse(String(rawData))
    } catch {
      return
    }

    const requestId = parsed.requestId
    if (!requestId || !this.pending.has(requestId)) {
      return
    }

    const pending = this.pending.get(requestId)
    if (!pending) {
      return
    }

    window.clearTimeout(pending.timer)
    this.pending.delete(requestId)

    if (parsed.success === false) {
      pending.reject(new Error(this.stringifyResponse(parsed.response) || '요청 실패'))
      return
    }

    pending.resolve(parsed.response)
  }

  private handleDisconnect(): void {
    this.ws = null
    this.rejectAllPending('Lightroom과의 WebSocket 연결이 끊어졌습니다.')
  }

  private rejectAllPending(message: string): void {
    for (const [requestId, pending] of this.pending.entries()) {
      window.clearTimeout(pending.timer)
      pending.reject(new Error(message))
      this.pending.delete(requestId)
    }
  }

  private stringifyResponse(value: unknown): string {
    if (typeof value === 'string') {
      return value
    }
    if (value === undefined || value === null) {
      return ''
    }
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
}
