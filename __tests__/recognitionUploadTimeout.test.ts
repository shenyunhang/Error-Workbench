import { cloudClient } from '../src/feature/artificial_intelligence/cloudClient';
import { isUploadCompleteProgress } from '../src/feature/artificial_intelligence/cloudImageUploadRequest';
import type { CloudRequestOptions } from '../src/feature/artificial_intelligence/types';

const OPTIONS: CloudRequestOptions = {
  baseUrl: 'https://api.example.com/v1',
  modelName: 'vision-model',
  apiKey: 'test-key',
  temperature: 0.2,
  timeoutMilliseconds: 60_000,
};

const IMAGE = {
  base64Data: 'AAEC',
  mimeType: 'image/jpeg',
  byteLength: 3,
};

interface UploadProgressEvent {
  lengthComputable: boolean;
  loaded: number;
  total: number;
}

/** 只实现平台 XMLHttpRequest 在识别链路里用到的那部分。 */
class FakeImageUploadRequest {
  static instances: FakeImageUploadRequest[] = [];

  readonly upload: { onprogress: ((event: UploadProgressEvent) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  onreadystatechange: (() => void) | null = null;
  readyState = 0;
  status = 200;
  responseText = '';
  method = '';
  url = '';
  readonly headers: Record<string, string> = {};
  body = '';
  aborted = false;

  constructor() {
    FakeImageUploadRequest.instances.push(this);
  }

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value;
  }

  send(body: string): void {
    this.body = body;
  }

  abort(): void {
    this.aborted = true;
    this.onabort?.();
  }

  emitUploadProgress(loaded: number, total: number): void {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total });
  }

  emitResponseHeaders(): void {
    this.readyState = 2;
    this.onreadystatechange?.();
  }

  /** content 是 choices[0].message.content，与 fetch 链路的解析口径一致。 */
  respond(content: string): void {
    this.responseText = JSON.stringify({
      choices: [{ message: { content } }],
    });
    this.status = 200;
    this.onload?.();
  }
}

function currentRequest(): FakeImageUploadRequest {
  const request = FakeImageUploadRequest.instances.at(-1);
  if (request === undefined) {
    throw new Error('没有发起带上传感知的识别请求');
  }
  return request;
}

/** 假计时器要先推进再断言 rejection，先把失败收下来避免未处理的 Promise。 */
function captureFailure(pending: Promise<unknown>): {
  settled: Promise<void>;
  read: () => unknown;
} {
  let failure: unknown = null;
  const settled = pending.then(
    () => undefined,
    (error: unknown) => {
      failure = error;
    },
  );
  return { settled, read: () => failure };
}

beforeEach(() => {
  jest.useFakeTimers();
  FakeImageUploadRequest.instances = [];
  (
    globalThis as unknown as { XMLHttpRequest: unknown }
  ).XMLHttpRequest = FakeImageUploadRequest;
});

afterEach(() => {
  delete (globalThis as unknown as { XMLHttpRequest?: unknown }).XMLHttpRequest;
  jest.useRealTimers();
});

describe('照片上传进度判定', () => {
  test('只有写满 contentLength 才算上传完成', () => {
    expect(
      isUploadCompleteProgress({
        lengthComputable: true,
        loaded: 100,
        total: 100,
      }),
    ).toBe(true);
    expect(
      isUploadCompleteProgress({
        lengthComputable: true,
        loaded: 101,
        total: 100,
      }),
    ).toBe(true);
    expect(
      isUploadCompleteProgress({
        lengthComputable: true,
        loaded: 99,
        total: 100,
      }),
    ).toBe(false);
    expect(
      isUploadCompleteProgress({
        lengthComputable: false,
        loaded: 100,
        total: 100,
      }),
    ).toBe(false);
    expect(
      isUploadCompleteProgress({
        lengthComputable: true,
        loaded: 0,
        total: 0,
      }),
    ).toBe(false);
  });
});

describe('识别超时从照片上传完成后起算', () => {
  test('带图请求走 XMLHttpRequest，纯文本请求仍走 fetch', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      async json() {
        return {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  errorCause: '',
                  faultyStep: '',
                  suggestion: '',
                }),
              },
            },
          ],
        };
      },
    });
    (globalThis as unknown as { fetch: unknown }).fetch = fetchMock;

    const pending = cloudClient.structureMultipleProblems(OPTIONS, IMAGE);
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(FakeImageUploadRequest.instances).toHaveLength(1);
    const request = currentRequest();
    expect(request.method).toBe('POST');
    expect(request.url).toBe('https://api.example.com/v1/chat/completions');
    expect(request.headers.Authorization).toBe('Bearer test-key');
    expect(request.body).toContain('data:image/jpeg;base64,AAEC');

    await cloudClient.diagnoseMistake(OPTIONS, {
      stemText: '题干',
      studentAnswer: '作答',
      referenceAnswer: '答案',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    request.emitUploadProgress(request.body.length, request.body.length);
    request.respond(JSON.stringify({ problems: [] }));
    await pending;
  });

  test('上传阶段用同一份设置值单独计时，超时报 upload-timeout', async () => {
    const failure = captureFailure(
      cloudClient.structureMultipleProblems(OPTIONS, IMAGE),
    );
    await Promise.resolve();
    await jest.advanceTimersByTimeAsync(59_000);
    expect(currentRequest().aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1_000);
    await failure.settled;
    expect(failure.read()).toMatchObject({
      reason: 'upload-timeout',
      message: expect.stringContaining('照片上传超时（60 秒）'),
    });
    expect(currentRequest().aborted).toBe(true);
  });

  test('上传耗时不吃识别预算，上传完成后重新拿满 60 秒', async () => {
    const failure = captureFailure(
      cloudClient.structureMultipleProblems(OPTIONS, IMAGE),
    );
    await Promise.resolve();
    const request = currentRequest();
    await jest.advanceTimersByTimeAsync(59_000);
    expect(request.aborted).toBe(false);
    request.emitUploadProgress(request.body.length, request.body.length);
    await jest.advanceTimersByTimeAsync(59_000);
    expect(request.aborted).toBe(false);
    // 上传阶段的计时器已被清掉，只保留识别阶段这一个。
    expect(jest.getTimerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(1_000);
    await failure.settled;
    expect(failure.read()).toMatchObject({
      reason: 'timeout',
      message: expect.stringContaining('识别超时（60 秒）'),
    });
  });

  test('响应头到达也能兜底切到识别阶段', async () => {
    const failure = captureFailure(
      cloudClient.structureMultipleProblems(OPTIONS, IMAGE),
    );
    await Promise.resolve();
    currentRequest().emitResponseHeaders();
    await jest.advanceTimersByTimeAsync(60_000);
    await failure.settled;
    expect(failure.read()).toMatchObject({ reason: 'timeout' });
  });

  test('重复的上传完成事件不会叠加计时器', async () => {
    const pending = cloudClient.structureMultipleProblems(OPTIONS, IMAGE);
    await Promise.resolve();
    const request = currentRequest();
    request.emitUploadProgress(request.body.length, request.body.length);
    request.emitUploadProgress(request.body.length, request.body.length);
    request.emitResponseHeaders();
    expect(jest.getTimerCount()).toBe(1);
    request.emitUploadProgress(request.body.length, request.body.length);
    request.respond(JSON.stringify({ problems: [] }));
    await pending;
    expect(jest.getTimerCount()).toBe(0);
  });

  test('上传完成后正常返回，不会留下计时器', async () => {
    const pending = cloudClient.structureMultipleProblems(OPTIONS, IMAGE);
    await Promise.resolve();
    const request = currentRequest();
    request.emitUploadProgress(request.body.length, request.body.length);
    request.respond(
      JSON.stringify({
        problems: [{ stemText: '第一题', boundingBox: null }],
      }),
    );
    const result = await pending;
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0].stemText).toBe('第一题');
    expect(jest.getTimerCount()).toBe(0);
  });

  test('请求发起前就已取消不会挂起', async () => {
    const controller = new AbortController();
    controller.abort();
    const failure = captureFailure(
      cloudClient.structureMultipleProblems(
        { ...OPTIONS, signal: controller.signal },
        IMAGE,
      ),
    );
    await failure.settled;
    expect(failure.read()).toMatchObject({ reason: 'cancelled' });
    expect(jest.getTimerCount()).toBe(0);
  });

  test('用户取消在上传阶段立即生效，不伪装成超时', async () => {
    const controller = new AbortController();
    const failure = captureFailure(
      cloudClient.structureMultipleProblems(
        { ...OPTIONS, signal: controller.signal },
        IMAGE,
      ),
    );
    await Promise.resolve();
    controller.abort();
    await failure.settled;
    expect(failure.read()).toMatchObject({ reason: 'cancelled' });
    expect(currentRequest().aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('静态接线', () => {
  test('两个带图入口都开启上传感知', () => {
    const source = (
      require('fs').readFileSync(
        'src/feature/artificial_intelligence/cloudClient.ts',
        'utf8',
      ) as string
    ).replace(/\r\n/g, '\n');
    expect(source).toContain('postCloudImageRequest');
    expect(source).toContain('waitForImageUpload = false');
    expect(source).toContain('onUploadComplete: handleUploadComplete');
    expect(source).toContain("'upload-timeout'");
    expect(source).toContain('STRUCTURE_PROBLEM_SYSTEM_PROMPT,\n      content,\n      true,');
    expect(source).toContain(
      'STRUCTURE_MULTIPLE_PROBLEMS_SYSTEM_PROMPT,\n      content,\n      true,',
    );
  });

  test('设置页、录入页、静态预览与文档口径同步', () => {
    const read = (path: string): string =>
      (require('fs').readFileSync(path, 'utf8') as string).replace(
        /\r\n/g,
        '\n',
      );
    expect(read('src/feature/artificial_intelligence/types.ts')).toContain(
      "'upload-timeout'",
    );
    expect(read('src/app/screens/settings/AiSettings.tsx')).toContain(
      '识别超时从照片上传完成后开始计时',
    );
    expect(read('src/app/screens/CaptureScreen.tsx')).toContain(
      '计时从照片拍完或选完后开始，上限与本次云端调用的识别超时相同',
    );
    expect(read('docs/ui-preview.html')).toContain(
      '计时从照片拍完或选完后开始，上限与本次云端调用的识别超时相同',
    );
    expect(read('README.md')).toContain('cloudImageUploadRequest.ts');
    expect(read('README.md')).toContain('上传阶段与识别阶段各拿满同一份设置值');
    expect(read('docs/architecture-design.md')).toContain(
      'isUploadCompleteProgress()',
    );
    expect(read('docs/architecture-design.md')).toContain(
      "'upload-timeout'",
    );
  });
});
