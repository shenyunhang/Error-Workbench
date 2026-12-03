import {
  ConfigServer,
  type HttpRequest,
  type HttpResponse,
  type ServerConfig,
} from 'react-native-nitro-http-server';

export type SynchronizationRequestHandler = (
  request: HttpRequest,
) => Promise<HttpResponse> | HttpResponse;

export interface SynchronizationServerHandle {
  port: number;
  stop(): Promise<void>;
}

/**
 * 全局只允许一个 ConfigServer 实例：该库把 callback handler 放在 native 全局槽里，
 * 启动第二个会覆盖第一个，所有端口的请求都会路由到最后启动的 handler。
 * request_timeout_secs 与 max_body_size 是 sticky globals，每次启动都显式传入期望值。
 */
const SERVER_CONFIGURATION: ServerConfig = {
  request_timeout_secs: 120,
  max_body_size: 50 * 1024 * 1024,
};

let activeServer: ConfigServer | null = null;

export async function startSynchronizationServer(
  handler: SynchronizationRequestHandler,
): Promise<SynchronizationServerHandle> {
  if (activeServer !== null) {
    await activeServer.stop();
    activeServer = null;
  }

  const server = new ConfigServer();
  const port = await server.start(0, handler, SERVER_CONFIGURATION, {
    host: '0.0.0.0',
    autoRestart: false,
  });

  if (port === 0) {
    throw new Error('局域网同步服务启动失败，未获得监听端口');
  }

  activeServer = server;

  return {
    port,
    async stop() {
      await server.stop();
      if (activeServer === server) {
        activeServer = null;
      }
    },
  };
}

export function buildJsonResponse(
  statusCode: number,
  body: unknown,
): HttpResponse {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  };
}

export function parseJsonRequest<T>(request: HttpRequest): T | null {
  if (typeof request.body !== 'string' || request.body.length === 0) {
    return null;
  }
  try {
    return JSON.parse(request.body) as T;
  } catch {
    return null;
  }
}
