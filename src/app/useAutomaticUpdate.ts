import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { getNetworkConnectionType } from '../platform/androidInstaller';
import {
  describeInstallationResult,
  runAutomaticUpdate,
  type AutomaticUpdateDependencies,
} from '../feature/update/automaticUpdate';
import { FOREGROUND_POLL_INTERVAL_MILLISECONDS } from '../feature/update/autoUpdatePolicy';
import type { UpdateProgress } from '../feature/update/androidUpdater';
import type { ReleaseInformation } from '../feature/update/releaseClient';
import {
  checkForApplicationUpdate,
  installApplicationUpdate,
} from '../feature/update/updateFlow';
import {
  readAutomaticUpdatePreferences,
  skipAutomaticReleaseVersion,
  writeAutomaticUpdateCheckState,
} from '../feature/update/automaticUpdateStorage';

export type AutomaticUpdatePhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'waiting'
  | 'installed'
  | 'failed';

export interface AutomaticUpdateViewState {
  phase: AutomaticUpdatePhase;
  message: string | null;
  release: ReleaseInformation | null;
  progressPercent: number | null;
  isBusy: boolean;
  checkNow: () => void;
  installNow: () => void;
  skipRelease: () => void;
}

function describeAwaitingReason(
  reason: 'manual' | 'offline' | 'waiting-for-wifi',
  versionName: string,
): string {
  if (reason === 'offline') {
    return `发现 ${versionName}，当前无网络，联网后会自动继续下载`;
  }
  if (reason === 'waiting-for-wifi') {
    return `发现 ${versionName}，当前非 WiFi，连接 WiFi 后会自动下载`;
  }
  return `发现 ${versionName}，已关闭自动下载，可手动下载安装或跳过此版本`;
}

function toProgressPercent(progress: UpdateProgress): number {
  return progress.totalBytes > 0
    ? Math.round((progress.bytesWritten / progress.totalBytes) * 100)
    : 0;
}

/**
 * 冷启动、回前台与前台定时都会触发一次尝试；是否真的访问 GitHub 由
 * shouldRunAutomaticCheck 节流。enabled 需等数据库与 versionCode 就绪后才置真。
 */
export function useAutomaticUpdate(enabled: boolean): AutomaticUpdateViewState {
  const [phase, setPhase] = useState<AutomaticUpdatePhase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [release, setRelease] = useState<ReleaseInformation | null>(null);
  const [progressPercent, setProgressPercent] = useState<number | null>(null);
  const busyRef = useRef(false);
  const releaseRef = useRef<ReleaseInformation | null>(null);

  const setCurrentRelease = useCallback((next: ReleaseInformation | null) => {
    releaseRef.current = next;
    setRelease(next);
  }, []);

  const buildDependencies = useCallback(
    (forced: boolean): AutomaticUpdateDependencies => ({
      now: () => Date.now(),
      readPreferences: readAutomaticUpdatePreferences,
      writePreferences: preferences =>
        writeAutomaticUpdateCheckState({
          lastCheckedAt: preferences.lastCheckedAt,
          lastCheckFailed: preferences.lastCheckFailed,
        }),
      checkLatest: checkForApplicationUpdate,
      readNetworkType: getNetworkConnectionType,
      download: installApplicationUpdate,
      onProgress: progress => {
        setPhase('downloading');
        setProgressPercent(toProgressPercent(progress));
      },
      forced,
    }),
    [],
  );

  const run = useCallback(
    async (forced: boolean): Promise<void> => {
      if (!enabled || busyRef.current) {
        return;
      }
      busyRef.current = true;
      setPhase('checking');
      try {
        const outcome = await runAutomaticUpdate(buildDependencies(forced));
        switch (outcome.status) {
          case 'not-checked':
            // 后台轮询被节流时不要覆盖已有的提示。
            setPhase('idle');
            break;
          case 'up-to-date':
            setCurrentRelease(null);
            setProgressPercent(null);
            setPhase('idle');
            setMessage(forced ? '当前已是 GitHub 上的最新版本' : null);
            break;
          case 'check-failed':
            setPhase('failed');
            setMessage(`自动检查失败：${outcome.message}`);
            break;
          case 'skipped':
            setPhase('idle');
            break;
          case 'awaiting-user-action':
            setCurrentRelease(outcome.release);
            setProgressPercent(null);
            setPhase('waiting');
            setMessage(
              describeAwaitingReason(outcome.reason, outcome.release.versionName),
            );
            break;
          case 'install-result': {
            const summary = describeInstallationResult(outcome.result);
            setPhase(summary.phase);
            setMessage(summary.message);
            if (!summary.keepRelease) {
              setCurrentRelease(null);
            } else {
              setCurrentRelease(outcome.release);
            }
            break;
          }
        }
      } catch (error) {
        setPhase('failed');
        setMessage(
          error instanceof Error ? error.message : '自动更新流程异常',
        );
      } finally {
        busyRef.current = false;
      }
    },
    [buildDependencies, enabled, setCurrentRelease],
  );

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    run(false).catch(error => {
      setMessage(error instanceof Error ? error.message : '自动更新流程异常');
    });
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        run(false).catch(() => undefined);
      }
    });
    const timer = setInterval(() => {
      run(false).catch(() => undefined);
    }, FOREGROUND_POLL_INTERVAL_MILLISECONDS);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [enabled, run]);

  const checkNow = useCallback(() => {
    run(true).catch(error => {
      setMessage(error instanceof Error ? error.message : '检查更新失败');
    });
  }, [run]);

  const installNow = useCallback(() => {
    const target = releaseRef.current;
    if (target === null || busyRef.current) {
      return;
    }
    busyRef.current = true;
    setPhase('downloading');
    setProgressPercent(0);
    installApplicationUpdate(target, progress => {
      setProgressPercent(toProgressPercent(progress));
    })
      .then(result => {
        const summary = describeInstallationResult(result);
        setPhase(summary.phase);
        setMessage(summary.message);
        if (!summary.keepRelease) {
          setCurrentRelease(null);
        }
      })
      .catch(error => {
        setPhase('failed');
        setMessage(error instanceof Error ? error.message : '安装失败');
      })
      .finally(() => {
        busyRef.current = false;
      });
  }, [setCurrentRelease]);

  const skipRelease = useCallback(() => {
    const target = releaseRef.current;
    if (target === null) {
      return;
    }
    skipAutomaticReleaseVersion(target.versionCode);
    setCurrentRelease(null);
    setPhase('idle');
    setProgressPercent(null);
    setMessage(`已跳过 ${target.versionName}，出现更高版本时仍会提醒`);
  }, [setCurrentRelease]);

  return {
    phase,
    message,
    release,
    progressPercent,
    isBusy: phase === 'checking' || phase === 'downloading',
    checkNow,
    installNow,
    skipRelease,
  };
}
