import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { getSetting } from '../../../data/database/repository';
import {
  DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
  type AutomaticUpdatePreferences,
} from '../../../feature/update/autoUpdatePolicy';
import {
  clearSkippedAutomaticReleaseVersion,
  describeLastAutomaticCheck,
  readAutomaticUpdatePreferences,
  saveAutomaticUpdatePreferences,
} from '../../../feature/update/automaticUpdateStorage';
import {
  DEFAULT_GITHUB_REPOSITORY,
  readReleaseAssetMirrorPrefix,
  readRepositorySettings,
  saveReleaseAssetMirrorPrefix,
  saveRepositorySettings,
} from '../../../feature/settings/providerSettings';
import {
  ActionButton,
  Card,
  MessageText,
  Pill,
  SectionTitle,
  StatusLine,
  TextField,
  ToggleRow,
  usePalette,
} from '../../components';
import { applicationStyles } from '../../styles';
import {
  describeAutomaticUpdateBadge,
  describeAutomaticUpdatePhase,
  isAutomaticUpdateAvailable,
} from '../../updateStatus';
import type { AutomaticUpdateViewState } from '../../useAutomaticUpdate';

interface GitHubUpdatesSettingsProps {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
  onAutomaticUpdateSettingsChanged: () => void;
  automaticUpdate: AutomaticUpdateViewState;
}

export default function GitHubUpdatesSettings({
  isDarkMode,
  onMessage,
  onAutomaticUpdateSettingsChanged,
  automaticUpdate,
}: GitHubUpdatesSettingsProps) {
  const palette = usePalette(isDarkMode);
  const updateBadge = describeAutomaticUpdateBadge(automaticUpdate);
  const [repositoryForm, setRepositoryForm] = useState({
    owner: 'shenyunhang',
    repository: DEFAULT_GITHUB_REPOSITORY,
  });
  const [assetMirrorForm, setAssetMirrorForm] = useState('');
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const [localInformation, setLocalInformation] = useState({
    installedVersionCode: '1',
    releaseEtag: '未缓存',
  });
  const [automaticUpdatePreferences, setAutomaticUpdatePreferences] =
    useState<AutomaticUpdatePreferences>(
      DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
    );

  const refresh = useCallback(() => {
    setRepositoryForm(readRepositorySettings());
    setAssetMirrorForm(readReleaseAssetMirrorPrefix());
    setAutomaticUpdatePreferences(readAutomaticUpdatePreferences());
    setLocalInformation({
      installedVersionCode: getSetting('current_version_code') ?? '1',
      releaseEtag: getSetting('release_etag') ?? '未缓存',
    });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleSaveRepository = useCallback(() => {
    saveRepositorySettings(repositoryForm.owner, repositoryForm.repository);
    setLocalMessage('GitHub 仓库信息已保存，可在本页直接检查更新');
    onMessage('GitHub 仓库信息已更新');
  }, [onMessage, repositoryForm]);

  const handleSaveAssetMirror = useCallback(() => {
    saveReleaseAssetMirrorPrefix(assetMirrorForm);
    const trimmed = assetMirrorForm.trim();
    setAssetMirrorForm(trimmed);
    setLocalMessage(
      trimmed.length === 0
        ? '已清空镜像，资产下载只走 github.com 直连'
        : '镜像已保存，直连失败时会自动改走它',
    );
  }, [assetMirrorForm]);

  const handleAutomaticUpdateChange = useCallback(
    (patch: Partial<Pick<
      AutomaticUpdatePreferences,
      | 'automaticCheckEnabled'
      | 'automaticDownloadEnabled'
      | 'downloadOnlyOnWifi'
    >>) => {
      const next = saveAutomaticUpdatePreferences(patch);
      setAutomaticUpdatePreferences(next);
      setLocalMessage('自动更新设置已保存');
      // 刚打开自动检查时立刻跑一次；关闭时不需要额外网络请求。
      if (patch.automaticCheckEnabled === true) {
        onAutomaticUpdateSettingsChanged();
      }
    },
    [onAutomaticUpdateSettingsChanged],
  );

  const handleClearSkippedVersion = useCallback(() => {
    clearSkippedAutomaticReleaseVersion();
    const next = readAutomaticUpdatePreferences();
    setAutomaticUpdatePreferences(next);
    setLocalMessage('已清除跳过的版本');
    onAutomaticUpdateSettingsChanged();
  }, [onAutomaticUpdateSettingsChanged]);

  return (
    <>
      <SectionTitle isDarkMode={isDarkMode}>仓库与镜像</SectionTitle>
      <TextField
        label="仓库所有者"
        value={repositoryForm.owner}
        onChangeText={owner =>
          setRepositoryForm(current => ({ ...current, owner }))
        }
        isDarkMode={isDarkMode}
      />
      <TextField
        label="仓库名"
        value={repositoryForm.repository}
        onChangeText={repository =>
          setRepositoryForm(current => ({ ...current, repository }))
        }
        isDarkMode={isDarkMode}
      />
      <ActionButton label="保存仓库信息" onPress={handleSaveRepository} />

      <TextField
        label="资产下载镜像（可留空）"
        value={assetMirrorForm}
        onChangeText={setAssetMirrorForm}
        isDarkMode={isDarkMode}
      />
      <ActionButton
        label="保存镜像地址"
        onPress={handleSaveAssetMirror}
      />
      <MessageText isDarkMode={isDarkMode}>
        检查更新要连两个域名：api.github.com 取版本列表，github.com 取
        version.json 和安装包。只有后者走不通时才需要镜像——填 ghproxy
        这类「前缀 + 原始地址」的加速站即可，末尾有没有斜杠都行，留空表示只用直连。
        直连成功时不会碰镜像，只有直连失败才改走它，安装包会跟着走同一条路。
        镜像是否可信由你自己判断，下载完仍按 version.json 里的 SHA-256 校验。
      </MessageText>

      <SectionTitle isDarkMode={isDarkMode}>自动更新</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <ToggleRow
          label="自动检查最新版本"
          description="冷启动、回到前台和前台轮询时按间隔检查 GitHub /releases/latest；ETag 条件请求避免触发限流"
          value={automaticUpdatePreferences.automaticCheckEnabled}
          onValueChange={value =>
            handleAutomaticUpdateChange({ automaticCheckEnabled: value })
          }
          isDarkMode={isDarkMode}
        />
        <ToggleRow
          label="发现新版本后自动下载"
          description="交给系统下载器在后台下载，退出 App 或锁屏也会继续；下载完成只在本页提示，必须点「立即安装」才会安装"
          value={automaticUpdatePreferences.automaticDownloadEnabled}
          onValueChange={value =>
            handleAutomaticUpdateChange({ automaticDownloadEnabled: value })
          }
          isDarkMode={isDarkMode}
        />
        <ToggleRow
          label="仅在 WiFi 下自动下载"
          description="APK 按本机架构下发，约 30 MB，约束由系统下载器执行，切到蜂窝网络会自动暂停并等待 WiFi；已下载且校验通过的包会复用，不重复下载"
          value={automaticUpdatePreferences.downloadOnlyOnWifi}
          onValueChange={value =>
            handleAutomaticUpdateChange({ downloadOnlyOnWifi: value })
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="已安装 versionCode"
          value={localInformation.installedVersionCode}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="上次自动检查"
          value={describeLastAutomaticCheck(automaticUpdatePreferences)}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="检查间隔"
          value={`${Math.round(
            automaticUpdatePreferences.checkIntervalMilliseconds / 3_600_000,
          )} 小时（失败后 1 小时重试）`}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="跳过的版本"
          value={
            automaticUpdatePreferences.skippedVersionCode > 0
              ? `versionCode ${automaticUpdatePreferences.skippedVersionCode}`
              : '无'
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="Release ETag"
          value={localInformation.releaseEtag}
          isDarkMode={isDarkMode}
        />
      </Card>
      <Card isDarkMode={isDarkMode}>
        <View style={applicationStyles.statusLine}>
          <Text
            style={[
              applicationStyles.label,
              applicationStyles.flexFill,
              { color: palette.mutedText },
            ]}>
            {describeAutomaticUpdatePhase(automaticUpdate)}
          </Text>
          <Pill
            label={updateBadge.label}
            tone={updateBadge.tone}
            isDarkMode={isDarkMode}
          />
        </View>
        <ActionButton
          label={automaticUpdate.isBusy ? '处理中…' : '立即检查 GitHub 最新版本'}
          onPress={automaticUpdate.checkNow}
          disabled={automaticUpdate.isBusy}
          tone="secondary"
          isDarkMode={isDarkMode}
        />
        {isAutomaticUpdateAvailable(automaticUpdate) ? (
          <ActionButton
            label={
              automaticUpdate.phase === 'downloading'
                ? `下载中… ${automaticUpdate.progressPercent ?? 0}%`
                : `下载更新包 ${automaticUpdate.release?.versionName ?? ''}`
            }
            onPress={automaticUpdate.downloadNow}
            disabled={automaticUpdate.isBusy}
            isDarkMode={isDarkMode}
          />
        ) : null}
        {isAutomaticUpdateAvailable(automaticUpdate) ? (
          <ActionButton
            label="跳过此版本"
            onPress={automaticUpdate.skipRelease}
            disabled={automaticUpdate.isBusy}
            tone="ghost"
            size="small"
            isDarkMode={isDarkMode}
          />
        ) : null}
      </Card>
      {automaticUpdate.pendingConfirmation !== null ? (
        <Card isDarkMode={isDarkMode}>
          <View style={applicationStyles.statusLine}>
            <Text
              style={[
                applicationStyles.label,
                applicationStyles.flexFill,
                { color: palette.text },
              ]}>
              更新包已就绪，等待确认
            </Text>
            <Pill
              label="待确认安装"
              tone="warning"
              isDarkMode={isDarkMode}
            />
          </View>
          <MessageText isDarkMode={isDarkMode}>
            {`${automaticUpdate.pendingConfirmation.release.versionName}（versionCode ${automaticUpdate.pendingConfirmation.release.versionCode}）已下载并通过 SHA-256 校验。只有点「立即安装」才会唤起系统安装器；点「稍后再说」不会安装，更新包仍留在本机。`}
          </MessageText>
          <ActionButton
            label={
              automaticUpdate.isBusy
                ? '处理中…'
                : `立即安装 ${automaticUpdate.pendingConfirmation.release.versionName}`
            }
            onPress={automaticUpdate.confirmInstall}
            disabled={automaticUpdate.isBusy}
            isDarkMode={isDarkMode}
          />
          <ActionButton
            label="稍后再说"
            onPress={automaticUpdate.dismissConfirmation}
            disabled={automaticUpdate.isBusy}
            tone="ghost"
            size="small"
            isDarkMode={isDarkMode}
          />
        </Card>
      ) : null}
      {automaticUpdate.message !== null ? (
        <MessageText
          isDarkMode={isDarkMode}
          tone={automaticUpdate.phase === 'failed' ? 'error' : 'normal'}>
          {automaticUpdate.message}
        </MessageText>
      ) : null}
      <ActionButton
        label="清除跳过的版本并重新检查"
        onPress={handleClearSkippedVersion}
        tone="secondary"
      />
      <MessageText isDarkMode={isDarkMode}>
        下载由系统下载器承担，App 里没有后台常驻服务，也不额外申请权限；回到前台会自动继续，下载完成后重新校验 SHA-256 并停在本页的待确认卡片，不会自动安装。
      </MessageText>
      <MessageText isDarkMode={isDarkMode}>
        只有点「立即安装」才会唤起系统安装器，系统弹窗里仍需再确认一次；升级完成后 App 会自动重启，系统不允许后台启动时给一条「更新完成」通知，点一下即可打开。待确认状态会记在本机：点「稍后再说」后包仍留着，下次打开 App 会再提醒一次，直到装上或点「跳过此版本」；退出 App 不会自动安装。更新包必须与已装版本使用同一签名，否则无法覆盖安装。
      </MessageText>

      {localMessage !== null ? (
        <MessageText isDarkMode={isDarkMode}>{localMessage}</MessageText>
      ) : null}
    </>
  );
}
