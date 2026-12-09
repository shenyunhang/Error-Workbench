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
  createManualCandidate,
  createFullPageBoundingBox,
  reRecognizeCapturedImage,
  splitEditableCandidate,
  type CapturedImageAsset,
} from '../src/feature/capture/capturePipeline';
import {
  CloudRequestError,
  type CloudRequestOptions,
} from '../src/feature/artificial_intelligence/types';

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
      width: 1400,
      height: 1050,
    },
  ],
};

const MULTIPLE_RESULT = {
  groupTitle: null,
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
      boundingBoxIsEstimated: false,
      isIncorrect: true,
    },
  ],
};

const COMBINED_RESULT = {
  groupTitle: null,
  problems: [
    {
      stemText: '看词语，写拼音（错题）：站立；木头；组词',
      stemLatex: '',
      answer: '站立：zhàn lì；木头：mù tou；组词：zǔ cí',
      analysis: '1. 站立读 zhàn。\n2. 木头读 mù tou。\n3. 组词读 zǔ cí。',
      knowledgePoints: ['拼音'],
      difficulty: 2,
      errorCause: '',
      boundingBox: { x: 0, y: 0, width: 1, height: 0.9 },
      boundingBoxIsEstimated: false,
      isIncorrect: true,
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

// 个别用例给 picker / 云端换成带副作用的实现，收尾时恢复默认，避免影响后续用例。
afterEach(() => {
  pickCamera.mockReset().mockResolvedValue(IMAGE_RESPONSE);
  structureMultiple.mockReset().mockResolvedValue(MULTIPLE_RESULT);
});

describe('拍照录入：配置前置检查与手动回退', () => {
  it('未配置云端模型时在打开相机之前就报错，不会让用户白拍一张', async () => {
    buildOptions.mockRejectedValue(new Error('尚未配置云端模型'));
    await expect(captureProblemCandidates('camera')).rejects.toMatchObject({
      reason: 'provider-not-configured',
      message: expect.stringContaining('设置 → AI 设置'),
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

  it('照片就绪后回传本次云端请求的实际超时，且早于云端调用', async () => {
    const order: string[] = [];
    pickCamera.mockImplementation(async () => {
      order.push('picker');
      return IMAGE_RESPONSE;
    });
    structureMultiple.mockImplementation(async () => {
      order.push('cloud');
      return MULTIPLE_RESULT;
    });
    const onImageReady = jest.fn(() => {
      order.push('image-ready');
    });
    await captureProblemCandidates('camera', undefined, { onImageReady });
    expect(onImageReady).toHaveBeenCalledWith({
      timeoutMilliseconds: OPTIONS.timeoutMilliseconds,
    });
    expect(order).toEqual(['picker', 'image-ready', 'cloud']);
  });

  it('照片就绪时已经取消则不回传计时启动，也不发起云端请求', async () => {
    const controller = new AbortController();
    pickCamera.mockImplementation(async () => {
      controller.abort();
      return IMAGE_RESPONSE;
    });
    const onImageReady = jest.fn();
    await expect(
      captureProblemCandidates('camera', undefined, {
        signal: controller.signal,
        onImageReady,
      }),
    ).rejects.toMatchObject({ reason: 'cancelled' });
    expect(onImageReady).not.toHaveBeenCalled();
    expect(structureMultiple).not.toHaveBeenCalled();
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

describe('整页录入的拆分口径与两级结构', () => {
  it('云端把三个错词合并成一道题时自动拆成三道候选', async () => {
    structureMultiple.mockResolvedValue(COMBINED_RESULT);
    const batch = await captureProblemCandidates('camera');
    expect(batch.candidates).toHaveLength(3);
    expect(batch.candidates.map(item => item.stemText)).toEqual([
      '看词语，写拼音（错题）：站立',
      '看词语，写拼音（错题）：木头',
      '看词语，写拼音（错题）：组词',
    ]);
    expect(batch.candidates[0].answer).toBe('zhàn lì');
    expect(batch.candidates.every(item => item.boundingBoxIsEstimated)).toBe(
      true,
    );
  });

  it('录入口径原样传给云端识别', async () => {
    await captureProblemCandidates('camera', undefined, {
      scope: 'entire-page',
    });
    expect(structureMultiple).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      undefined,
      'entire-page',
      // 第二个批次没有传入学科档案，提示词里用九门内置学科兜底。
      expect.arrayContaining(['语文', '数学', '英语']),
    );
  });

  it('只收错题口径下整页全对时给出「没有找到答错的题目」而不是识别失败', async () => {
    structureMultiple.mockResolvedValue({
      problems: [],
      groupTitle: '想一想，算一算。',
      subject: '数学',
      skippedSections: [],
    });
    const batch = await captureProblemCandidates('camera', undefined, {
      scope: 'incorrect-only',
    });
    expect(batch.mode).toBe('manual');
    // 手动批次自带一条空白候选，供用户直接框选补录。
    expect(batch.candidates).toHaveLength(1);
    expect(batch.candidates[0].stemText).toBe('');
    expect(batch.notice).toContain('没有找到答错');
    expect(batch.notice).not.toContain('识别失败');
    expect(batch.recognizedSubjectName).toBe('数学');
  });

  it('整页只有听力题或抄写题时返回跳过说明而不是报错', async () => {
    structureMultiple.mockResolvedValue({
      problems: [],
      groupTitle: null,
      subject: '英语',
      skippedSections: [
        { title: 'Listen and tick', reason: 'listening', itemCount: 4 },
      ],
    });
    const batch = await captureProblemCandidates('camera', undefined, {
      scope: 'entire-page',
    });
    expect(batch.mode).toBe('manual');
    expect(batch.candidates).toHaveLength(1);
    expect(batch.notice).toContain('Listen and tick');
    expect(batch.skippedSections).toHaveLength(1);
    expect(batch.recognizedSubjectName).toBe('英语');
  });

  it('手动批次也带上所选口径，不默认丢掉整页录入设置', async () => {
    const batch = await captureManualProblemCandidates('camera', 'entire-page');
    expect(batch.scope).toBe('entire-page');
  });

  it('学科与学生归属在云端批次、手动批次、手动回退与入库时都保留', async () => {
    const assignment = {
      subjectId: 'subject-mathematics',
      studentId: 'student-xiaoming',
    };
    const cloudBatch = await captureProblemCandidates('camera', undefined, {
      assignment,
    });
    expect(cloudBatch.subjectId).toBe(assignment.subjectId);
    expect(cloudBatch.studentId).toBe(assignment.studentId);

    const manualBatch = await captureManualProblemCandidates(
      'camera',
      'entire-page',
      assignment,
    );
    expect(manualBatch.subjectId).toBe(assignment.subjectId);
    expect(manualBatch.studentId).toBe(assignment.studentId);

    structureMultiple.mockRejectedValue(new Error('HTTP 401'));
    const fallbackBatch = await captureProblemCandidates('camera', undefined, {
      assignment,
    });
    expect(fallbackBatch.mode).toBe('manual');
    expect(fallbackBatch.subjectId).toBe(assignment.subjectId);
    expect(fallbackBatch.studentId).toBe(assignment.studentId);

    await commitProblemCandidates(cloudBatch, cloudBatch.candidates);
    const firstInsert = (insertProblem as jest.Mock).mock.calls[0][0];
    expect(firstInsert.subjectId).toBe(assignment.subjectId);
    expect(firstInsert.studentId).toBe(assignment.studentId);
  });

  it('没有传归属时批次写 null，不会把筛选用的特殊值写进数据库', async () => {
    const batch = await captureProblemCandidates('camera');
    expect(batch.subjectId).toBeNull();
    expect(batch.studentId).toBeNull();
  });

  it('云端给出大题标题且有两道以上小题时自动建立大题并挂接子题', async () => {
    structureMultiple.mockResolvedValue({
      groupTitle: '看词语，写拼音',
      problems: [
        MULTIPLE_RESULT.problems[0],
        {
          ...MULTIPLE_RESULT.problems[0],
          stemText: '第二题',
        },
      ],
    });
    (insertProblem as jest.Mock)
      .mockReturnValueOnce('group-identifier')
      .mockReturnValueOnce('leaf-one')
      .mockReturnValueOnce('leaf-two');
    const batch = await captureProblemCandidates('camera');
    expect(batch.groupTitle).toBe('看词语，写拼音');
    const result = await commitProblemCandidates(batch, batch.candidates);
    expect(result.groupProblemIdentifiers).toEqual(['group-identifier']);
    expect(result.problemIdentifiers).toEqual(['leaf-one', 'leaf-two']);
    const calls = (insertProblem as jest.Mock).mock.calls;
    expect(calls[0][0].isGroup).toBe(true);
    expect(calls[0][0].parentProblemIdentifier).toBeNull();
    expect(calls[1][0].parentProblemIdentifier).toBe('group-identifier');
    expect(calls[2][0].parentProblemIdentifier).toBe('group-identifier');
  });

  it('校对页手动指定的大题优先于自动分组', async () => {
    const batch = await captureManualProblemCandidates('camera');
    const groupCandidate = {
      ...createManualCandidate(createFullPageBoundingBox()),
      localIdentifier: 'group-local',
      stemText: '第四大题',
      isGroup: true,
    };
    const leafCandidate = {
      ...createManualCandidate({ x: 0, y: 0, width: 0.5, height: 0.2 }),
      localIdentifier: 'leaf-local',
      stemText: '第 1 小题',
      parentLocalIdentifier: 'group-local',
    };
    (insertProblem as jest.Mock)
      .mockReturnValueOnce('manual-group')
      .mockReturnValueOnce('manual-leaf');
    const result = await commitProblemCandidates(batch, [
      groupCandidate,
      leafCandidate,
    ]);
    expect(result.groupProblemIdentifiers).toEqual(['manual-group']);
    const calls = (insertProblem as jest.Mock).mock.calls;
    expect(calls[0][0].isGroup).toBe(true);
    expect(calls[1][0].parentProblemIdentifier).toBe('manual-group');
  });

  it('校对页手动拆分允许按顿号切，并为每项生成新标识', () => {
    const candidate = {
      ...createManualCandidate(createFullPageBoundingBox()),
      stemText: '题目：站立、木头、组词',
      answer: 'a、b、c',
    };
    const split = splitEditableCandidate(candidate);
    expect(split).toHaveLength(3);
    expect(new Set(split.map(item => item.localIdentifier)).size).toBe(3);
    expect(split.every(item => item.boundingBoxIsEstimated)).toBe(true);
  });

  it('拆不出并列项时返回原候选，不改变标识', () => {
    const candidate = {
      ...createManualCandidate(createFullPageBoundingBox()),
      stemText: '只有一道题',
    };
    expect(splitEditableCandidate(candidate)).toEqual([candidate]);
  });
});

describe('识别等待与题界坐标', () => {
  it('超时后不再发起第二次单题请求，直接保留照片退回手动录入', async () => {
    structureMultiple.mockRejectedValue(
      new CloudRequestError('timeout', '识别超时'),
    );
    const batch = await captureProblemCandidates('camera');
    expect(structureMultiple).toHaveBeenCalledTimes(1);
    expect(structureSingle).not.toHaveBeenCalled();
    expect(batch.mode).toBe('manual');
    expect(batch.notice).toContain('识别超时');
  });

  it('网络失败同样不重试，避免等待翻倍', async () => {
    structureMultiple.mockRejectedValue(
      new CloudRequestError('request-failed', 'HTTP 401', 401),
    );
    const batch = await captureProblemCandidates('camera');
    expect(structureSingle).not.toHaveBeenCalled();
    expect(batch.mode).toBe('manual');
  });

  it('只有返回内容格式不兼容时才用短超时重试单题提示词', async () => {
    structureMultiple.mockRejectedValue(
      new CloudRequestError('response-not-json', '不是 JSON'),
    );
    structureSingle.mockResolvedValue({
      stemText: '单题结果',
      stemLatex: '',
      answer: '1',
      analysis: '',
      knowledgePoints: [],
      difficulty: 1,
      errorCause: '',
    });
    const batch = await captureProblemCandidates('camera');
    expect(structureSingle).toHaveBeenCalledTimes(1);
    const retryOptions = structureSingle.mock.calls[0][0];
    expect(retryOptions.timeoutMilliseconds).toBeLessThanOrEqual(20_000);
    expect(batch.mode).toBe('cloud');
    expect(batch.candidates[0].stemText).toBe('单题结果');
  });

  it('用户取消后不产生手动批次，也不会重试', async () => {
    structureMultiple.mockRejectedValue(
      new CloudRequestError('cancelled', '已取消识别'),
    );
    await expect(captureProblemCandidates('camera')).rejects.toMatchObject({
      reason: 'cancelled',
    });
    expect(structureSingle).not.toHaveBeenCalled();
  });

  it('把原图尺寸与取消信号传给云端请求', async () => {
    const controller = new AbortController();
    const batch = await captureProblemCandidates('camera', undefined, {
      signal: controller.signal,
    });
    expect(buildOptions).toHaveBeenCalledWith(controller.signal);
    expect(structureMultiple.mock.calls[0][1]).toMatchObject({
      width: 1400,
      height: 1050,
    });
    expect(batch.asset.width).toBe(1400);
    expect(batch.asset.height).toBe(1050);
  });
});

describe('重新识别复用校对页里已有的照片', () => {
  const storedAsset: CapturedImageAsset = {
    base64Data: 'AAEC',
    mimeType: 'image/jpeg',
    byteLength: 3,
    sha256: 'a'.repeat(64),
    source: 'camera',
    width: 1400,
    height: 1050,
  };

  it('不再打开相机，用同一张照片返回 cloud 批次', async () => {
    const batch = await reRecognizeCapturedImage(storedAsset, {
      scope: 'entire-page',
    });
    expect(pickCamera).not.toHaveBeenCalled();
    expect(batch.mode).toBe('cloud');
    expect(batch.asset).toBe(storedAsset);
    expect(batch.scope).toBe('entire-page');
    expect(structureMultiple.mock.calls[0][1]).toMatchObject({
      base64Data: 'AAEC',
      width: 1400,
      height: 1050,
    });
    expect(structureMultiple.mock.calls[0][3]).toBe('entire-page');
  });

  it('云端失败时抛错而不是退回手动批次', async () => {
    structureMultiple.mockRejectedValue(new Error('HTTP 401'));
    await expect(reRecognizeCapturedImage(storedAsset)).rejects.toMatchObject({
      reason: 'cloud-failed',
      message: 'HTTP 401',
    });
    expect(pickCamera).not.toHaveBeenCalled();
  });

  it('已经取消的信号不发起云端请求', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      reRecognizeCapturedImage(storedAsset, { signal: controller.signal }),
    ).rejects.toMatchObject({ reason: 'cancelled' });
    expect(structureMultiple).not.toHaveBeenCalled();
  });
});
