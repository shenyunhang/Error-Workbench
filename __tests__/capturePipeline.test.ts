jest.mock('react-native-image-picker', () => ({
  launchCamera: jest.fn(),
  launchImageLibrary: jest.fn(),
}));

jest.mock('react-native-quick-crypto', () => ({
  createHash: () => ({
    update: () => undefined,
    digest: () => 'a'.repeat(64),
  }),
}));

jest.mock('../src/platform/permissions', () => ({
  buildPermissionGuidance: () => '权限提示',
}));

jest.mock('../src/data/database/repository', () => ({
  generateIdentifier: jest.fn(() => 'identifier-fixed'),
  insertProblem: jest.fn(() => 'problem-fixed'),
}));

jest.mock('../src/data/attachment_store', () => ({
  writeAttachment: jest.fn(async () => 'aa/hash.jpg'),
}));

jest.mock('../src/feature/artificial_intelligence/cloudConfiguration', () => ({
  buildCloudRequestOptions: jest.fn(),
}));

jest.mock('../src/feature/artificial_intelligence/cloudClient', () => ({
  cloudClient: {
    structureMultipleProblems: jest.fn(),
    structureProblem: jest.fn(),
  },
}));

import { launchCamera } from 'react-native-image-picker';
import { writeAttachment } from '../src/data/attachment_store';
import { insertProblem } from '../src/data/database/repository';
import { buildCloudRequestOptions } from '../src/feature/artificial_intelligence/cloudConfiguration';
import { cloudClient } from '../src/feature/artificial_intelligence/cloudClient';
import {
  CaptureError,
  captureAndStoreAllProblems,
  captureManualProblemCandidates,
  captureProblemCandidates,
  commitProblemCandidates,
} from '../src/feature/capture/capturePipeline';
import type { CloudRequestOptions } from '../src/feature/artificial_intelligence/types';

const OPTIONS: CloudRequestOptions = {
  baseUrl: 'https://api.example.com/v1',
  modelName: 'vision-model',
  apiKey: 'test-key',
  temperature: 0.2,
  timeoutMilliseconds: 5_000,
};

const IMAGE_RESPONSE = {
  didCancel: false,
  assets: [
    {
      base64: 'AAEC',
      type: 'image/jpeg',
      fileSize: 3,
    },
  ],
};

const MULTIPLE_RESULT = {
  problems: [
    {
      stemText: '第一题',
      stemLatex: '',
      answer: '1',
      analysis: '',
      knowledgePoints: [],
      difficulty: 1,
      errorCause: '',
      boundingBox: { x: 0, y: 0, width: 1, height: 0.2 },
    },
  ],
};

const pickCamera = launchCamera as jest.Mock;
const buildOptions = buildCloudRequestOptions as jest.Mock;
const structureMultiple = cloudClient.structureMultipleProblems as jest.Mock;
const structureSingle = cloudClient.structureProblem as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  pickCamera.mockResolvedValue(IMAGE_RESPONSE);
  buildOptions.mockResolvedValue(OPTIONS);
  structureMultiple.mockResolvedValue(MULTIPLE_RESULT);
  structureSingle.mockRejectedValue(new Error('单题也失败'));
});

describe('拍照录入：配置前置检查与手动回退', () => {
  it('未配置云端模型时在打开相机之前就报错，不会让用户白拍一张', async () => {
    buildOptions.mockRejectedValue(new Error('尚未配置云端模型'));
    await expect(captureProblemCandidates('camera')).rejects.toMatchObject({
      reason: 'provider-not-configured',
      message: expect.stringContaining('设置 → 云端模型'),
    });
    expect(pickCamera).not.toHaveBeenCalled();
  });

  it('云端识别失败时保留照片并退回手动录入', async () => {
    structureMultiple.mockRejectedValue(new Error('HTTP 401'));
    const batch = await captureProblemCandidates('camera');
    expect(pickCamera).toHaveBeenCalledTimes(1);
    expect(batch.mode).toBe('manual');
    expect(batch.notice).toContain('HTTP 401');
    expect(batch.asset.base64Data).toBe('AAEC');
    expect(batch.candidates).toHaveLength(1);
    expect(batch.candidates[0].isManuallyAdded).toBe(true);
    expect(batch.candidates[0].boundingBox).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });

  it('云端成功时返回 cloud 批次且不带 notice', async () => {
    const batch = await captureProblemCandidates('camera');
    expect(batch.mode).toBe('cloud');
    expect(batch.notice).toBeNull();
    expect(batch.candidates[0].stemText).toBe('第一题');
  });

  it('手动录入入口完全不读取云端配置', async () => {
    const batch = await captureManualProblemCandidates('camera');
    expect(buildOptions).not.toHaveBeenCalled();
    expect(structureMultiple).not.toHaveBeenCalled();
    expect(batch.mode).toBe('manual');
    expect(batch.notice).toContain('不调用云端模型');
  });

  it('快速录入关闭手动回退，云端失败时明确抛错', async () => {
    structureMultiple.mockRejectedValue(new Error('云端不可达'));
    await expect(captureAndStoreAllProblems('camera')).rejects.toMatchObject({
      reason: 'cloud-failed',
      message: '云端不可达',
    });
  });

  it('手动批次填好题干后可以正常入库', async () => {
    const batch = await captureManualProblemCandidates('camera');
    batch.candidates[0].stemText = '手写的题干';
    const result = await commitProblemCandidates(batch, batch.candidates);
    expect(writeAttachment).toHaveBeenCalledWith(
      'a'.repeat(64),
      'image/jpeg',
      'AAEC',
    );
    expect(insertProblem).toHaveBeenCalledTimes(1);
    expect(result.problemIdentifiers).toEqual(['problem-fixed']);
  });

  it('没有勾选任何可保存题目时拒绝入库', async () => {
    const batch = await captureManualProblemCandidates('camera');
    await expect(
      commitProblemCandidates(batch, batch.candidates),
    ).rejects.toBeInstanceOf(CaptureError);
  });
});
