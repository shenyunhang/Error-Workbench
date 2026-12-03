import React, { useCallback, useEffect, useState } from 'react';
import {
  SafeAreaView,
  Text,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native';
import { initializeDatabase } from '../data/database/migrations';
import {
  captureAndStoreAllProblems,
  captureProblemCandidates,
  type CaptureCandidateBatch,
  type CaptureSource,
} from '../feature/capture/capturePipeline';
import { refreshInstalledVersionCode } from '../feature/update/updateFlow';
import { useAutomaticUpdate } from './useAutomaticUpdate';
import { MessageText, usePalette } from './components';
import CaptureReviewScreen from './screens/CaptureReviewScreen';
import HomeScreen from './screens/HomeScreen';
import LibraryScreen from './screens/LibraryScreen';
import ProblemDetailScreen from './screens/ProblemDetailScreen';
import ReviewScreen from './screens/ReviewScreen';
import SettingsScreen from './screens/SettingsScreen';
import SynchronizationScreen from './screens/SynchronizationScreen';
import { applicationStyles } from './styles';

type TabKey = 'home' | 'library' | 'review' | 'synchronization' | 'settings';

const TAB_DEFINITIONS: Array<{ key: TabKey; icon: string; label: string }> = [
  { key: 'home', icon: '⌂', label: '首页' },
  { key: 'library', icon: '▤', label: '错题库' },
  { key: 'review', icon: '↻', label: '复习' },
  { key: 'synchronization', icon: '⇄', label: '同步' },
  { key: 'settings', icon: '⚙', label: '设置' },
];

export default function WorkbenchApp() {
  const isDarkMode = useColorScheme() === 'dark';
  const palette = usePalette(isDarkMode);
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [detailIdentifier, setDetailIdentifier] = useState<string | null>(null);
  const [captureBatch, setCaptureBatch] =
    useState<CaptureCandidateBatch | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isCapturing, setIsCapturing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [initializationError, setInitializationError] = useState<string | null>(
    null,
  );
  // 自动更新要读数据库配置与真实 versionCode，必须等启动初始化完成再开启。
  const [startupReady, setStartupReady] = useState(false);

  const notifyDataChanged = useCallback(() => {
    setRefreshVersion(current => current + 1);
  }, []);

  useEffect(() => {
    try {
      initializeDatabase();
      refreshInstalledVersionCode()
        .then(() => {
          notifyDataChanged();
          setStartupReady(true);
        })
        .catch(() => {
          notifyDataChanged();
          setStartupReady(true);
        });
    } catch (error) {
      setInitializationError(
        error instanceof Error ? error.message : '本地数据库初始化失败',
      );
    }
  }, [notifyDataChanged]);

  const automaticUpdate = useAutomaticUpdate(startupReady);

  const handleCapture = useCallback(
    async (source: CaptureSource, skipReview: boolean) => {
      setIsCapturing(true);
      setMessage(skipReview ? '正在识别并直接入库…' : '正在调用云端模型分割并识别题目…');
      try {
        if (skipReview) {
          const result = await captureAndStoreAllProblems(source);
          setMessage(`已直接录入 ${result.problemIdentifiers.length} 道题`);
          notifyDataChanged();
        } else {
          const batch = await captureProblemCandidates(source);
          setCaptureBatch(batch);
          setMessage(null);
        }
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '录入失败');
      } finally {
        setIsCapturing(false);
      }
    },
    [notifyDataChanged],
  );

  const handleCaptureCommitted = useCallback(
    (problemCount: number) => {
      setCaptureBatch(null);
      setMessage(`已录入 ${problemCount} 道题，可在错题库继续校对`);
      setActiveTab('library');
      notifyDataChanged();
    },
    [notifyDataChanged],
  );

  const handleOpenDetail = useCallback((problemIdentifier: string) => {
    setDetailIdentifier(problemIdentifier);
  }, []);

  const renderActiveScreen = () => {
    if (captureBatch !== null) {
      return (
        <CaptureReviewScreen
          isDarkMode={isDarkMode}
          batch={captureBatch}
          onCancel={() => setCaptureBatch(null)}
          onCommitted={handleCaptureCommitted}
        />
      );
    }
    if (detailIdentifier !== null) {
      return (
        <ProblemDetailScreen
          isDarkMode={isDarkMode}
          problemIdentifier={detailIdentifier}
          onBack={() => setDetailIdentifier(null)}
          onDataChanged={notifyDataChanged}
          onMessage={setMessage}
        />
      );
    }

    switch (activeTab) {
      case 'library':
        return (
          <LibraryScreen
            isDarkMode={isDarkMode}
            refreshVersion={refreshVersion}
            onOpenDetail={handleOpenDetail}
            onMessage={setMessage}
          />
        );
      case 'review':
        return (
          <ReviewScreen
            isDarkMode={isDarkMode}
            refreshVersion={refreshVersion}
            onDataChanged={notifyDataChanged}
            onMessage={setMessage}
            onOpenDetail={handleOpenDetail}
          />
        );
      case 'synchronization':
        return (
          <SynchronizationScreen
            isDarkMode={isDarkMode}
            onDataChanged={notifyDataChanged}
            onMessage={setMessage}
          />
        );
      case 'settings':
        return (
          <SettingsScreen
            isDarkMode={isDarkMode}
            onMessage={setMessage}
            onAutomaticUpdateSettingsChanged={automaticUpdate.checkNow}
          />
        );
      default:
        return (
          <HomeScreen
            isDarkMode={isDarkMode}
            isCapturing={isCapturing}
            refreshVersion={refreshVersion}
            onCapture={handleCapture}
            onMessage={setMessage}
            onOpenPermissionGuide={() => setActiveTab('settings')}
            automaticUpdate={automaticUpdate}
          />
        );
    }
  };

  const isOverlayVisible =
    captureBatch !== null || detailIdentifier !== null;

  return (
    <SafeAreaView
      style={[
        applicationStyles.container,
        { backgroundColor: palette.background },
      ]}>
      {initializationError !== null ? (
        <MessageText isDarkMode={isDarkMode} tone="error">
          {initializationError}
        </MessageText>
      ) : null}
      {message !== null && !isOverlayVisible ? (
        <View style={applicationStyles.messageContainer}>
          <MessageText isDarkMode={isDarkMode}>{message}</MessageText>
        </View>
      ) : null}

      <View style={applicationStyles.flexFill}>{renderActiveScreen()}</View>

      {!isOverlayVisible ? (
        <View
          style={[
            applicationStyles.tabBar,
            {
              borderTopColor: palette.border,
              backgroundColor: palette.surface,
            },
          ]}>
          {TAB_DEFINITIONS.map(tab => (
            <TouchableOpacity
              key={tab.key}
              style={applicationStyles.tabItem}
              onPress={() => {
                setActiveTab(tab.key);
                setMessage(null);
              }}>
              <Text
                style={[
                  applicationStyles.tabIcon,
                  {
                    color:
                      activeTab === tab.key ? palette.primary : palette.mutedText,
                  },
                ]}>
                {tab.icon}
              </Text>
              <Text
                style={[
                  applicationStyles.tabLabel,
                  {
                    color:
                      activeTab === tab.key ? palette.primary : palette.mutedText,
                  },
                ]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
    </SafeAreaView>
  );
}
