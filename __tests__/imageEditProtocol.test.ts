import {
  IMAGE_EDIT_CREDENTIAL_IDENTIFIER,
  ImageEditResponseError,
  buildImageEditEndpoint,
  computeBase64ByteLength,
  describeImageEditHttpFailure,
  detectImageMimeType,
  expandCropRegion,
  parseImageEditResponse,
  resolveImageEditConfiguration,
} from '../src/feature/handwriting_removal/imageEditProtocol';
import { listSynchronizedCredentialIdentifiers } from '../src/feature/synchronization/credentialIdentifiers';

describe('buildImageEditEndpoint', () => {
  it.each([
    ['https://api.example.com/v1', 'https://api.example.com/v1/images/edits'],
    ['https://api.example.com/v1/', 'https://api.example.com/v1/images/edits'],
    [' https://api.example.com/v1/images/edits ', 'https://api.example.com/v1/images/edits'],
    [
      'https://api.example.com/v1/chat/completions',
      'https://api.example.com/v1/images/edits',
    ],
  ])('%s → %s', (input, expected) => {
    expect(buildImageEditEndpoint(input)).toBe(expected);
  });
});

describe('resolveImageEditConfiguration', () => {
  const fallback = { baseUrl: 'https://recognition.example.com/v1', apiKey: 'sk-recognition' };

  it('模型名称为空时视为未启用', () => {
    const result = resolveImageEditConfiguration(
      { baseUrl: 'https://a.example.com/v1', modelName: '  ', apiKey: 'sk' },
      fallback,
    );
    expect(result.isReady).toBe(false);
  });

  it('自填地址与 Key 时不沿用识别配置', () => {
    const result = resolveImageEditConfiguration(
      { baseUrl: 'https://a.example.com/v1', modelName: 'gpt-image-1', apiKey: 'sk-own' },
      fallback,
    );
    expect(result).toEqual({
      isReady: true,
      configuration: {
        endpoint: 'https://a.example.com/v1/images/edits',
        modelName: 'gpt-image-1',
        apiKey: 'sk-own',
        usesRecognitionProvider: false,
      },
    });
  });

  it('地址与 Key 留空时沿用识别用的云端模型配置', () => {
    const result = resolveImageEditConfiguration(
      { baseUrl: '', modelName: 'gpt-image-1', apiKey: '' },
      fallback,
    );
    expect(result.isReady).toBe(true);
    if (result.isReady) {
      expect(result.configuration.endpoint).toBe(
        'https://recognition.example.com/v1/images/edits',
      );
      expect(result.configuration.apiKey).toBe('sk-recognition');
      expect(result.configuration.usesRecognitionProvider).toBe(true);
    }
  });

  it('没有可沿用的配置时给出可读原因', () => {
    expect(
      resolveImageEditConfiguration({ baseUrl: '', modelName: 'm', apiKey: '' }, null),
    ).toMatchObject({ isReady: false });
    expect(
      resolveImageEditConfiguration(
        { baseUrl: 'https://a.example.com/v1', modelName: 'm', apiKey: '' },
        null,
      ),
    ).toMatchObject({ isReady: false, message: expect.stringContaining('API Key') });
  });

  it('拒绝非 HTTPS 地址', () => {
    expect(
      resolveImageEditConfiguration(
        { baseUrl: 'http://a.example.com/v1', modelName: 'm', apiKey: 'sk' },
        null,
      ),
    ).toMatchObject({ isReady: false, message: expect.stringContaining('HTTPS') });
  });
});

describe('parseImageEditResponse', () => {
  it('读取 b64_json', () => {
    expect(parseImageEditResponse({ data: [{ b64_json: 'iVBORabc' }] })).toEqual({
      kind: 'base64',
      base64Data: 'iVBORabc',
    });
  });

  it('b64_json 带 data URL 前缀时去掉前缀', () => {
    expect(
      parseImageEditResponse({ data: [{ b64_json: 'data:image/png;base64,iVBORabc' }] }),
    ).toEqual({ kind: 'base64', base64Data: 'iVBORabc' });
  });

  it('读取 http(s) url 与 data url', () => {
    expect(parseImageEditResponse({ data: [{ url: 'https://cdn.example.com/a.png' }] })).toEqual({
      kind: 'url',
      url: 'https://cdn.example.com/a.png',
    });
    expect(
      parseImageEditResponse({ data: [{ url: 'data:image/jpeg;base64,/9j/xyz' }] }),
    ).toEqual({ kind: 'base64', base64Data: '/9j/xyz' });
  });

  it.each([
    [null],
    [[]],
    [{}],
    [{ data: [] }],
    [{ data: [{}] }],
    [{ data: [{ url: 'ftp://x' }] }],
  ])('非法响应 %j 抛出可读错误', payload => {
    expect(() => parseImageEditResponse(payload)).toThrow(ImageEditResponseError);
  });

  it('HTTP 200 中的 error 字段优先报出', () => {
    expect(() =>
      parseImageEditResponse({ error: { message: 'model not found' }, data: [] }),
    ).toThrow('model not found');
  });
});

describe('describeImageEditHttpFailure', () => {
  it('带上状态码提示与服务端说明', () => {
    expect(describeImageEditHttpFailure(401, { error: { message: 'bad key' } })).toBe(
      '图像编辑接口返回 HTTP 401（API Key 无效或没有图像编辑权限）：bad key',
    );
    expect(describeImageEditHttpFailure(404, null)).toContain('images/edits');
    expect(describeImageEditHttpFailure(500, 'oops')).toBe('图像编辑接口返回 HTTP 500');
  });
});

describe('detectImageMimeType 与 computeBase64ByteLength', () => {
  it('按魔数识别类型，未知按 PNG', () => {
    expect(detectImageMimeType('/9j/4AAQ')).toBe('image/jpeg');
    expect(detectImageMimeType('iVBORw0KGgo')).toBe('image/png');
    expect(detectImageMimeType('UklGRiQA')).toBe('image/webp');
    expect(detectImageMimeType('R0lGOD')).toBe('image/png');
  });

  it('扣除 base64 填充', () => {
    expect(computeBase64ByteLength('')).toBe(0);
    expect(computeBase64ByteLength('YWJj')).toBe(3);
    expect(computeBase64ByteLength('YWI=')).toBe(2);
    expect(computeBase64ByteLength('YQ==')).toBe(1);
  });
});

describe('expandCropRegion', () => {
  it('没有题界时取整张图', () => {
    expect(expandCropRegion(null)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it('四周外扩并裁到 [0,1]', () => {
    const region = expandCropRegion({ x: 0.01, y: 0.5, width: 0.5, height: 0.49 }, 0.02);
    expect(region.x).toBe(0);
    expect(region.y).toBeCloseTo(0.48);
    expect(region.width).toBeCloseTo(0.53);
    expect(region.height).toBeCloseTo(0.52);
  });

  it('退化题界回落到整张图', () => {
    expect(expandCropRegion({ x: 2, y: 2, width: 0, height: 0 }, 0)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });
});

describe('listSynchronizedCredentialIdentifiers', () => {
  it('在大模型凭据之外加上图像编辑凭据并去重', () => {
    expect(
      listSynchronizedCredentialIdentifiers(['default-cloud-provider', IMAGE_EDIT_CREDENTIAL_IDENTIFIER]),
    ).toEqual(['default-cloud-provider', IMAGE_EDIT_CREDENTIAL_IDENTIFIER]);
    expect(listSynchronizedCredentialIdentifiers([])).toEqual([IMAGE_EDIT_CREDENTIAL_IDENTIFIER]);
  });
});
