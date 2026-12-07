import React, { useCallback, useEffect, useState } from 'react';
import { Text } from 'react-native';
import {
  inspectImageEditConfiguration,
  readImageEditSettings,
  saveImageEditSettings,
} from '../feature/handwriting_removal/handwritingRemoval';
import type {
  ImageEditConfigurationResult,
  ImageEditSettings,
} from '../feature/handwriting_removal/imageEditProtocol';
import { ActionButton, Card, StatusLine, TextField, usePalette } from './components';
import { applicationStyles } from './styles';

function describeStatus(status: ImageEditConfigurationResult | null): string {
  if (status === null) {
    return '读取中…';
  }
  if (!status.isReady) {
    return '未就绪';
  }
  return status.configuration.usesRecognitionProvider
    ? `已就绪 · ${status.configuration.modelName}（部分沿用云端模型配置）`
    : `已就绪 · ${status.configuration.modelName}`;
}

/** AI 设置页「去手写（实验）」：配置 OpenAI 兼容的 images/edits 图像编辑接口。 */
export function HandwritingRemovalSettingsCard({
  isDarkMode,
  onMessage,
}: {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
}) {
  const palette = usePalette(isDarkMode);
  const [form, setForm] = useState<ImageEditSettings>({
    baseUrl: '',
    modelName: '',
    apiKey: '',
  });
  const [status, setStatus] = useState<ImageEditConfigurationResult | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const refreshStatus = useCallback(() => {
    inspectImageEditConfiguration().then(setStatus);
  }, []);

  useEffect(() => {
    readImageEditSettings()
      .then(setForm)
      .catch(() => undefined);
    refreshStatus();
  }, [refreshStatus]);

  const handleSave = useCallback(async () => {
    setIsSaving(true);
    try {
      await saveImageEditSettings(form);
      onMessage(
        form.modelName.trim().length === 0
          ? '已清空图像编辑模型，详情页不再提供「生成空白题图」'
          : '去手写配置已保存',
      );
      refreshStatus();
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '保存去手写配置失败');
    } finally {
      setIsSaving(false);
    }
  }, [form, onMessage, refreshStatus]);

  return (
    <Card isDarkMode={isDarkMode}>
      <TextField
        label="图像编辑模型名称（留空即关闭本功能）"
        value={form.modelName}
        onChangeText={modelName => setForm(current => ({ ...current, modelName }))}
        placeholder="例如 gpt-image-1"
        isDarkMode={isDarkMode}
      />
      <TextField
        label="服务地址（OpenAI 兼容 /v1；留空沿用云端模型地址）"
        value={form.baseUrl}
        onChangeText={baseUrl => setForm(current => ({ ...current, baseUrl }))}
        placeholder="https://api.example.com/v1"
        keyboardType="url"
        isDarkMode={isDarkMode}
      />
      <TextField
        label="API Key（明文显示；留空沿用云端模型的 API Key）"
        value={form.apiKey}
        onChangeText={apiKey => setForm(current => ({ ...current, apiKey }))}
        isDarkMode={isDarkMode}
      />
      <StatusLine label="状态" value={describeStatus(status)} isDarkMode={isDarkMode} />
      {status !== null && !status.isReady ? (
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          {status.message}
        </Text>
      ) : null}
      <ActionButton
        label={isSaving ? '保存中…' : '保存去手写配置'}
        onPress={handleSave}
        disabled={isSaving}
        tone="secondary"
        isDarkMode={isDarkMode}
      />
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        在题目详情页点「生成空白题图」，会把这道题按题界裁出来，发到 images/edits 接口擦掉作答与批改痕迹，结果作为空白题图保存并随局域网同步；组卷打印可选用空白题图。生成效果取决于模型，可能改动印刷内容，打印前请核对。配置与 API Key 会随局域网同步加密发送到已配对设备。
      </Text>
    </Card>
  );
}
