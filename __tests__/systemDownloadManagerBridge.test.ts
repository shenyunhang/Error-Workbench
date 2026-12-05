import { NativeModules } from 'react-native';
import {
  appendSystemDownloadChunk,
  enqueueSystemDownload,
  getSupportedDeviceAbis,
} from '../src/platform/systemDownloadManager';

// 替身必须在工厂里创建：jest.mock 会被提升到 import 之前，
// 工厂里引用外层变量时那个变量还没赋值。
jest.mock('react-native', () => ({
  NativeModules: {
    UpdateDownloadManager: {
      enqueue: jest.fn(async () => 42),
      query: jest.fn(async () => ({
        state: 'running',
        bytesWritten: 10,
        totalBytes: 100,
        reason: '',
      })),
      remove: jest.fn(async () => true),
      appendFile: jest.fn(async () => 1_234),
      supportedAbis: jest.fn(async () => ['arm64-v8a', 'armeabi-v7a']),
    },
  },
  Platform: { OS: 'android' },
}));

const nativeModule = NativeModules.UpdateDownloadManager as unknown as Record<
  string,
  jest.Mock
>;

beforeEach(() => {
  jest.clearAllMocks();
  nativeModule.supportedAbis.mockResolvedValue(['arm64-v8a', 'armeabi-v7a']);
  nativeModule.appendFile.mockResolvedValue(1_234);
});

describe('系统下载器的原生桥接', () => {
  test('断点续传起点原样透传给原生层，由它转成 Range 请求头', async () => {
    nativeModule.enqueue.mockResolvedValue(42);
    await enqueueSystemDownload({
      url: 'https://example.invalid/app.apk',
      destinationSubPath: 'update/app.chunk.apk',
      wifiOnly: false,
      title: '标题',
      description: '说明',
      rangeStart: 4_096,
    });
    expect(nativeModule.enqueue).toHaveBeenCalledWith(
      'https://example.invalid/app.apk',
      'update/app.chunk.apk',
      false,
      '标题',
      '说明',
      4_096,
    );
  });

  test('分片合并返回累积文件的新长度', async () => {
    expect(
      await appendSystemDownloadChunk(
        'update/app.chunk.apk',
        'update/app.part.apk',
      ),
    ).toBe(1_234);
    expect(nativeModule.appendFile).toHaveBeenCalledWith(
      'update/app.chunk.apk',
      'update/app.part.apk',
    );
  });

  test('设备 ABI 按系统给出的优先级原样返回', async () => {
    expect(await getSupportedDeviceAbis()).toEqual([
      'arm64-v8a',
      'armeabi-v7a',
    ]);
  });

  test('原生层返回异常数据或直接抛错时退化成空数组，调用方回落顶层包', async () => {
    nativeModule.supportedAbis.mockResolvedValue(null);
    expect(await getSupportedDeviceAbis()).toEqual([]);

    nativeModule.supportedAbis.mockResolvedValue(['arm64-v8a', '', 42]);
    expect(await getSupportedDeviceAbis()).toEqual(['arm64-v8a']);

    nativeModule.supportedAbis.mockRejectedValue(new Error('模块不可用'));
    expect(await getSupportedDeviceAbis()).toEqual([]);
  });
});
