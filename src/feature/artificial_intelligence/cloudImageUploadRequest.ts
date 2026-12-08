/**
 * 带图片上传感知的云端识别请求。
 *
 * React Native 的 fetch 不暴露请求体发送进度，无法知道照片什么时候传完，
 * 超时只能从「请求发出」开始算，慢网络下上传会吃掉模型推理的预算。
 * 平台侧的 XMLHttpRequest 有 upload 进度：Android NetworkingModule 用
 * ProgressRequestBody 包住每个请求体，写满 contentLength 时必发一次
 * didSendNetworkData（loaded === total），JS 侧 dispatch 成 upload 的
 * progress 事件。用这个事件把「上传阶段」与「模型推理阶段」分开。
 * 超时预算本身由 cloudClient 管理，这里只负责发请求并回报上传完成时刻。
 */

export interface CloudHttpResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export interface CloudImageUploadRequestInput {
  url: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
  /** 请求体发完时调用一次，用来把超时预算切到识别阶段。 */
  onUploadComplete: () => void;
}

/** 平台只在写满 contentLength 时把 done 事件发成 loaded === total 的 progress。 */
export function isUploadCompleteProgress(event: {
  lengthComputable: boolean;
  loaded: number;
  total: number;
}): boolean {
  return (
    event.lengthComputable && event.total > 0 && event.loaded >= event.total
  );
}

/**
 * 测试结果与 Node 环境没有平台的 XMLHttpRequest 实现，退化为 fetch：
 * 这时拿不到上传完成事件，按「请求发出即上传完成」处理，行为与改动前一致。
 */
async function postWithoutUploadProgress(
  input: CloudImageUploadRequestInput,
): Promise<CloudHttpResponse> {
  input.onUploadComplete();
  return fetch(input.url, {
    method: 'POST',
    headers: input.headers,
    body: input.body,
    signal: input.signal,
  });
}

export async function postCloudImageRequest(
  input: CloudImageUploadRequestInput,
): Promise<CloudHttpResponse> {
  if (typeof XMLHttpRequest === 'undefined') {
    return postWithoutUploadProgress(input);
  }

  return new Promise<CloudHttpResponse>((resolve, reject) => {
    const request = new XMLHttpRequest();
    let uploadCompleted = false;
    let settled = false;
    const handleExternalAbort = () => {
      request.abort();
    };
    const removeExternalAbortListener = () => {
      try {
        input.signal.removeEventListener('abort', handleExternalAbort);
      } catch {
        // 部分 AbortSignal 实现不完整，忽略清理失败。
      }
    };
    const settle = (finish: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      removeExternalAbortListener();
      finish();
    };
    const markUploadComplete = () => {
      if (uploadCompleted) {
        return;
      }
      uploadCompleted = true;
      input.onUploadComplete();
    };

    request.open('POST', input.url);
    Object.entries(input.headers).forEach(([name, value]) => {
      request.setRequestHeader(name, value);
    });

    request.upload.onprogress = event => {
      if (isUploadCompleteProgress(event)) {
        markUploadComplete();
      }
    };
    // 响应头到达说明请求体已被服务端完整接收。某些运行环境只发中途进度、
    // 不发写满那一次，这里兜底一次，避免识别阶段的超时永远不启动。
    request.onreadystatechange = () => {
      if (request.readyState >= 2) {
        markUploadComplete();
      }
    };
    request.onload = () => {
      settle(() =>
        resolve({
          ok: request.status >= 200 && request.status < 300,
          status: request.status,
          text: () => Promise.resolve(request.responseText),
          json: () =>
            Promise.resolve(JSON.parse(request.responseText) as unknown),
        }),
      );
    };
    request.onerror = () => {
      settle(() => reject(new Error('云端请求失败，请检查网络与服务地址')));
    };
    request.onabort = () => {
      settle(() => reject(new Error('aborted')));
    };

    if (input.signal.aborted) {
      handleExternalAbort();
      // 还没 send 时平台 XHR 的 abort() 不会派发 abort 事件，
      // 这里必须显式 settle，否则整次识别的 Promise 永远不返回。
      settle(() => reject(new Error('aborted')));
      return;
    }
    try {
      input.signal.addEventListener('abort', handleExternalAbort, {
        once: true,
      });
    } catch {
      // 与 cloudClient 的取消处理一致：不支持监听时由超时兜底。
    }
    request.send(input.body);
  });
}
