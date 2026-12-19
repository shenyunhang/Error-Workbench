import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Text, TouchableOpacity } from 'react-native';
import {
  BACKUP_DIRECTORY,
  exportBackupArchive,
  getBackupStatus,
  importBackupArchive,
  listBackupFiles,
} from '../../../feature/backup/backupArchive';
import {
  ActionButton,
  Card,
  MessageText,
  SectionTitle,
  StatusLine,
  usePalette,
} from '../../components';
import { applicationStyles } from '../../styles';

interface LocalBackupSettingsProps {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
}

export default function LocalBackupSettings({
  isDarkMode,
  onMessage,
}: LocalBackupSettingsProps) {
  const palette = usePalette(isDarkMode);
  const [backupFiles, setBackupFiles] = useState<string[]>([]);
  const [selectedBackupFile, setSelectedBackupFile] = useState<string | null>(
    null,
  );
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<ReturnType<
    typeof getBackupStatus
  > | null>(null);

  const refresh = useCallback(() => {
    setBackupStatus(getBackupStatus());
    listBackupFiles()
      .then(setBackupFiles)
      .catch(() => setBackupFiles([]));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleExport = useCallback(async () => {
    setIsExporting(true);
    try {
      const result = await exportBackupArchive();
      setLocalMessage(
        `已导出 ${result.recordCount} 条记录、${result.attachmentCount} 个附件到 ${result.filePath}`,
      );
      refresh();
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '导出失败');
    } finally {
      setIsExporting(false);
    }
  }, [refresh]);

  const handleImport = useCallback(() => {
    if (selectedBackupFile === null) {
      setLocalMessage('请先选择一个备份文件');
      return;
    }
    const runImport = async () => {
      setIsImporting(true);
      try {
        const result = await importBackupArchive(selectedBackupFile);
        setLocalMessage(
          `导入完成：读取 ${result.recordCount} 条记录，LWW 写入 ${result.writtenRecordCount} 条，写入附件 ${result.writtenAttachmentCount} 个`,
        );
        refresh();
        onMessage('备份导入完成');
      } catch (error) {
        setLocalMessage(error instanceof Error ? error.message : '导入失败');
      } finally {
        setIsImporting(false);
      }
    };
    Alert.alert(
      '导入这份备份？',
      '备份按版本先后与本机数据合并，内容较新的记录会覆盖本机同名记录；导入前会先自动做一份快照，可在同步页回滚。',
      [
        { text: '取消', style: 'cancel' },
        { text: '导入', onPress: runImport },
      ],
    );
  }, [onMessage, refresh, selectedBackupFile]);

  return (
    <>
      <SectionTitle isDarkMode={isDarkMode}>本地备份</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="同步游标"
          value={String(backupStatus?.cursor ?? 0)}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="上次导出"
          value={
            backupStatus?.lastExportedAt == null
              ? '从未'
              : new Date(backupStatus.lastExportedAt).toLocaleString()
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="上次导入"
          value={
            backupStatus?.lastImportedAt == null
              ? '从未'
              : new Date(backupStatus.lastImportedAt).toLocaleString()
          }
          isDarkMode={isDarkMode}
        />
        <MessageText isDarkMode={isDarkMode}>
          备份目录：{BACKUP_DIRECTORY}
        </MessageText>
        <MessageText isDarkMode={isDarkMode}>
          归档为单个 JSON 文件（记录 + 附件 base64），导入按 LWW 合并而非整库覆盖。请自行把文件复制到其它设备或网盘。
        </MessageText>
      </Card>
      <ActionButton
        label={isExporting ? '正在导出…' : '导出本机备份'}
        onPress={handleExport}
        disabled={isExporting}
      />
      {backupFiles.length === 0 ? (
        <MessageText isDarkMode={isDarkMode}>备份目录里还没有归档文件</MessageText>
      ) : (
        backupFiles.map(filePath => (
          <TouchableOpacity
            key={filePath}
            style={[
              applicationStyles.listItem,
              {
                backgroundColor: palette.surface,
                borderColor:
                  selectedBackupFile === filePath
                    ? palette.primary
                    : palette.border,
              },
            ]}
            onPress={() => setSelectedBackupFile(filePath)}>
            <Text
              style={[applicationStyles.listItemMeta, { color: palette.text }]}
              numberOfLines={1}
              ellipsizeMode="middle">
              {filePath}
            </Text>
          </TouchableOpacity>
        ))
      )}
      <ActionButton
        label={isImporting ? '正在导入…' : '导入选中的备份'}
        onPress={handleImport}
        disabled={isImporting || selectedBackupFile === null}
        tone="secondary"
      />

      {localMessage !== null ? (
        <MessageText isDarkMode={isDarkMode}>{localMessage}</MessageText>
      ) : null}
    </>
  );
}
