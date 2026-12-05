import { readFileSync } from 'fs';
import { join } from 'path';
import {
  LEGACY_PROVIDER_CONFIGURATION_TRANSFER_FORMAT,
  PROVIDER_CONFIGURATION_TRANSFER_FIELDS,
  parseProviderConfiguration,
  serializeProviderConfiguration,
  type ProviderConfigurationTransfer,
} from '../src/feature/settings/providerConfigTransfer';

const SAMPLE: ProviderConfigurationTransfer = {
  baseUrl: 'https://api.example.com/v1',
  modelName: 'vision-model',
  apiKey: 'sk-plaintext-example',
};

function readSource(relativePath: string): string {
  return readFileSync(join(__dirname, '..', relativePath), 'utf8');
}

describe('大模型配置剪贴板格式', () => {
  test('只导出服务地址、模型名称与 API Key 三项，可原样解析回来', () => {
    const serialized = serializeProviderConfiguration(SAMPLE);
    const exported = JSON.parse(serialized) as Record<string, unknown>;
    expect(Object.keys(exported)).toEqual(['baseUrl', 'modelName', 'apiKey']);
    expect(Object.keys(exported)).toEqual([...PROVIDER_CONFIGURATION_TRANSFER_FIELDS]);
    expect(exported).toEqual(SAMPLE);
    expect(serialized).not.toContain('temperature');
    expect(serialized).not.toContain('promptTemplate');
    expect(serialized).not.toContain('format');
    expect(serialized).not.toContain('version');
    expect(parseProviderConfiguration(serialized)).toEqual(SAMPLE);
  });

  test('即使调用方多塞了字段，导出也只保留三项', () => {
    const serialized = serializeProviderConfiguration({
      ...SAMPLE,
      temperature: 0.2,
      promptTemplate: '请拆题',
    } as ProviderConfigurationTransfer);
    expect(Object.keys(JSON.parse(serialized))).toEqual(['baseUrl', 'modelName', 'apiKey']);
  });

  test('导出时去掉服务地址与模型名称两端空白，API Key 原样保留', () => {
    const serialized = serializeProviderConfiguration({
      baseUrl: '  https://api.example.com/v1  ',
      modelName: ' vision-model ',
      apiKey: 'sk-plaintext-example',
    });
    expect(JSON.parse(serialized)).toEqual(SAMPLE);
  });

  test('空剪贴板、非 JSON 与非对象明确报错', () => {
    expect(() => parseProviderConfiguration('   ')).toThrow('剪贴板为空');
    expect(() => parseProviderConfiguration('随便复制的一段文字')).toThrow(
      '剪贴板内容不是合法的配置 JSON',
    );
    expect(() => parseProviderConfiguration('[1, 2]')).toThrow('配置内容不是一个对象');
    expect(() => parseProviderConfiguration('"https://a.example.com"')).toThrow(
      '配置内容不是一个对象',
    );
  });

  test('与大模型配置无关的 JSON 拒绝导入', () => {
    expect(() =>
      parseProviderConfiguration(JSON.stringify({ name: '别的应用', value: 1 })),
    ).toThrow('不是大模型配置');
  });

  test('仍能导入旧版带 format 外壳的配置，只取三项、忽略温度与提示词', () => {
    const legacy = JSON.stringify({
      format: LEGACY_PROVIDER_CONFIGURATION_TRANSFER_FORMAT,
      version: 1,
      provider: { ...SAMPLE, temperature: 0.7, promptTemplate: '旧提示词' },
    });
    expect(parseProviderConfiguration(legacy)).toEqual(SAMPLE);
    expect(() =>
      parseProviderConfiguration(
        JSON.stringify({ format: LEGACY_PROVIDER_CONFIGURATION_TRANSFER_FORMAT, version: 1 }),
      ),
    ).toThrow('缺少 provider 配置');
  });

  test('服务地址必须 HTTPS，模型名称不能为空，三项都必须是文本', () => {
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
    expect(() =>
      parseProviderConfiguration(
        JSON.stringify({ baseUrl: 'https://a.example.com', modelName: 'm' }),
      ),
    ).toThrow('API Key 必须是文本');
    expect(() =>
      parseProviderConfiguration(
        JSON.stringify({ baseUrl: 'https://a.example.com', modelName: 3, apiKey: '' }),
      ),
    ).toThrow('模型名称 必须是文本');
  });

  test('允许导入 API Key 为空的配置', () => {
    const transfer = parseProviderConfiguration(
      serializeProviderConfiguration({ ...SAMPLE, apiKey: '' }),
    );
    expect(transfer.apiKey).toBe('');
  });
});

describe('剪贴板导入导出的接线', () => {
  const providerSettingsSource = readSource('src/feature/settings/providerSettings.ts');

  test('导出只读取服务地址、模型名称与 API Key', () => {
    const exportBody = providerSettingsSource.slice(
      providerSettingsSource.indexOf('export async function readProviderConfigurationTransfer'),
      providerSettingsSource.indexOf('export async function applyProviderConfigurationTransfer'),
    );
    expect(exportBody).not.toContain('temperature');
    expect(exportBody).not.toContain('promptTemplate');
  });

  test('导入保留本机原有的温度与系统提示词', () => {
    expect(providerSettingsSource).toContain(
      'temperature: existing?.temperature ?? 0.2',
    );
    expect(providerSettingsSource).toContain(
      'promptTemplate: existing?.promptTemplate ?? STRUCTURE_PROBLEM_SYSTEM_PROMPT',
    );
    expect(providerSettingsSource).not.toContain('transfer.temperature');
    expect(providerSettingsSource).not.toContain('transfer.promptTemplate');
  });
});
