import {
  PROVIDER_CONFIGURATION_TRANSFER_FORMAT,
  PROVIDER_CONFIGURATION_TRANSFER_VERSION,
  parseProviderConfiguration,
  serializeProviderConfiguration,
  type ProviderConfigurationTransfer,
} from '../src/feature/settings/providerConfigTransfer';

const SAMPLE: ProviderConfigurationTransfer = {
  baseUrl: 'https://api.example.com/v1',
  modelName: 'vision-model',
  temperature: 0.2,
  promptTemplate: '请拆题',
  apiKey: 'sk-plaintext-example',
};

describe('大模型配置剪贴板格式', () => {
  test('序列化包含格式标识、版本与明文 API Key，可原样解析回来', () => {
    const serialized = serializeProviderConfiguration(SAMPLE);
    expect(JSON.parse(serialized)).toMatchObject({
      format: PROVIDER_CONFIGURATION_TRANSFER_FORMAT,
      version: PROVIDER_CONFIGURATION_TRANSFER_VERSION,
    });
    expect(serialized).toContain('sk-plaintext-example');
    expect(parseProviderConfiguration(serialized)).toEqual(SAMPLE);
  });

  test('空剪贴板与非 JSON 明确报错', () => {
    expect(() => parseProviderConfiguration('   ')).toThrow('剪贴板为空');
    expect(() => parseProviderConfiguration('随便复制的一段文字')).toThrow(
      '剪贴板内容不是合法的配置 JSON',
    );
  });

  test('格式标识与版本不匹配时拒绝导入', () => {
    expect(() =>
      parseProviderConfiguration(
        JSON.stringify({ format: 'other-app', version: 1, provider: SAMPLE }),
      ),
    ).toThrow('不是本应用导出的大模型配置');
    expect(() =>
      parseProviderConfiguration(
        JSON.stringify({
          format: PROVIDER_CONFIGURATION_TRANSFER_FORMAT,
          version: 99,
          provider: SAMPLE,
        }),
      ),
    ).toThrow('配置格式版本不兼容');
  });

  test('服务地址必须 HTTPS，模型名称不能为空', () => {
    expect(() =>
      parseProviderConfiguration(
        serializeProviderConfiguration({ ...SAMPLE, baseUrl: 'http://api.example.com' }),
      ),
    ).toThrow('服务地址必须使用 HTTPS');
    expect(() =>
      parseProviderConfiguration(
        serializeProviderConfiguration({ ...SAMPLE, modelName: '   ' }),
      ),
    ).toThrow('模型名称不能为空');
  });

  test('温度越界、缺少字段与缺 provider 都被拒绝', () => {
    expect(() =>
      parseProviderConfiguration(
        serializeProviderConfiguration({ ...SAMPLE, temperature: 3 }),
      ),
    ).toThrow('温度必须在 0 到 2 之间');
    expect(() =>
      parseProviderConfiguration(
        JSON.stringify({
          format: PROVIDER_CONFIGURATION_TRANSFER_FORMAT,
          version: PROVIDER_CONFIGURATION_TRANSFER_VERSION,
        }),
      ),
    ).toThrow('缺少 provider 配置');
    expect(() =>
      parseProviderConfiguration(
        JSON.stringify({
          format: PROVIDER_CONFIGURATION_TRANSFER_FORMAT,
          version: PROVIDER_CONFIGURATION_TRANSFER_VERSION,
          provider: { baseUrl: 'https://a.example.com', modelName: 'm' },
        }),
      ),
    ).toThrow('必须是文本');
  });

  test('允许导入不含 API Key 的配置', () => {
    const transfer = parseProviderConfiguration(
      serializeProviderConfiguration({ ...SAMPLE, apiKey: '' }),
    );
    expect(transfer.apiKey).toBe('');
  });
});
