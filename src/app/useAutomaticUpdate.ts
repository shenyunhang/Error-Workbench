import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { getNetworkConnectionType } from '../platform/androidInstaller';
import {
  describeInstallationResult,
  runAutomaticUpdate,
  type AutomaticUpdateDependencies,
} from '../feature/update/automaticUpdate';
import { FOREGROUND_POLL_INTERVAL_MILLISECONDS } from '../feature/update/autoUpdatePolicy';
import type {
  DownloadedUpdate,
  UpdateInstallationResult,
  UpdateProgress,
} from '../feature/update/androidUpdater';
import {
  downloadUpdateInBackground,
  readPendingBackgroundDownload,
} from '../feature/update/backgroundApkDownload';
import type { ReleaseInformation } from '../feature/update/releaseClient';
import {
  checkForApplicationUpdate,
  downloadApplicationUpdate,
  installDownloadedApplicationUpdate,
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
  | 'awaiting-confirmation'
  | 'installing'
  | 'installed'
  | 'waiting'
  | 'failed';

export interface AutomaticUpdateViewState {
  phase: AutomaticUpdatePhase;
  message: string | null;
  release: ReleaseInformation | null;
  progressPercent: number | null;
  isBusy: boolean;
  /**
   * 下载完成、等待用户确认的更新包。只存在内存里，不写 app_setting：
   * 退出 App 或进程被回收后不再恢复，磁盘上的 APK 仍会被复用，但必须重新确认。
   */
  pendingConfirmation: DownloadedUpdate | null;
  checkNow: () => void;
  downloadNow: () => void;
  confirmInstall: () => void;
  dismissConfirmation: () => void;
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
  return `发现 ${versionName}，已关闭自动下载，可手动下载更新包或跳过此版本`;
}

function toProgressPercent(progress: UpdateProgress): number {
  return progress.totalBytes > 0
    ? Math.round((progress.bytesWritten / progress.totalBytes) * 100)
    : 0;
}

/**
 * 冷启动、回前台与前台定时都会触发一次尝试；是否真的访问 GitHub 由
 * shouldRunAutomaticCheck 节流。enabled 需等数据库与 versionCode 就绪后才置真。
 * 下载完成只落到「待确认」，只有用户点「立即安装」才会唤起系统安装器。
 */
export function useAutomaticUpdate(enabled: boolean): AutomaticUpdateViewState {
  const [phase, setPhase] = useState<AutomaticUpdatePhase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [release, setRelease] = useState<ReleaseInformation | null>(null);
  const [progressPercent, setProgressPercent] = useState<number | null>(null);
  const [pendingConfirmation, setPendingConfirmation] =
    useState<DownloadedUpdate | null>(null);
  const busyRef = useRef(false);
  const releaseRef = useRef<ReleaseInformation | null>(null);
  const confirmationRef = useRef<DownloadedUpdate | null>(null);

  const setCurrentRelease = useCallback((next: ReleaseInformation | null) => {
    releaseRef.current = next;
    setRelease(next);
  }, []);

  const setCurrentConfirmation = useCallback(
    (next: DownloadedUpdate | null) => {
      confirmationRef.current = next;
      setPendingConfirmation(next);
    },
    [],
  );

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
      download: downloadApplicationUpdate,
      onProgress: progress => {
        setPhase('downloading');
        setProgressPercent(toProgressPercent(progress));
      },
      forced,
    }),
    [],
  );

  const applyDownloadResult = useCallback(
    (result: UpdateInstallationResult, target: ReleaseInformation) => {
      const summary = describeInstallationResult(result);
      setPhase(summary.phase);
      setMessage(summary.message);
      if (result.status === 'ready-to-install') {
        setCurrentConfirmation(result.downloadedUpdate);
      } else if (
        result.status === 'installed' ||
        result.status === 'checksum-mismatch' ||
        result.status === 'download-failed' ||
        result.status === 'background-pending'
      ) {
        // 安装已唤起、包已损坏或还在下载中时都不该留着旧的确认卡。
        // permission-required 要保留：用户开启权限后回来还要再点一次「立即安装」。
        setCurrentConfirmation(null);
      }
      if (summary.keepRelease) {
        setCurrentRelease(target);
      } else {
        setCurrentRelease(null);
      }
    },
    [setCurrentConfirmation, setCurrentRelease],
  );

  const run = useCallback(
    async (forced: boolean): Promise<void> => {
      if (!enabled || busyRef.current || confirmationRef.current !== null) {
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
          case 'download-result':
            applyDownloadResult(outcome.downloadResult, outcome.release);
            break;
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
    [applyDownloadResult, buildDependencies, enabled, setCurrentRelease],
  );

  /**
   * 冷启动 / 回前台先恢复挂起的系统下载：进程可能在上次下载途中被回收，
   * 而 DownloadManager 已经把包下完，这里重新附着、校验后停在待确认。
   * 已经有待确认的包时直接让出，避免重复检查把确认卡覆盖掉。
   */
  const resume = useCallback(
    async (forced: boolean): Promise<void> => {
      if (!enabled || busyRef.current || confirmationRef.current !== null) {
        return;
      }
      const pending = readPendingBackgroundDownload();
      if (pending === null) {
        await run(forced);
        return;
      }
      busyRef.current = true;
      setPhase('downloading');
      setCurrentRelease(pending.release);
      setProgressPercent(null);
      setMessage(null);
      try {
        const result = await downloadUpdateInBackground(pending.release, {
          wifiOnly: pending.wifiOnly,
          onProgress: progress => {
            setPhase('downloading');
            setProgressPercent(toProgressPercent(progress));
          },
        });
        applyDownloadResult(result, pending.release);
      } catch (error) {
        setPhase('failed');
        setMessage(
          error instanceof Error ? error.message : '恢复后台下载失败',
        );
      } finally {
        busyRef.current = false;
      }
    },
    [applyDownloadResult, enabled, run, setCurrentRelease],
  );

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    resume(false).catch(error => {
      setMessage(error instanceof Error ? error.message : '自动更新流程异常');
    });
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        resume(false).catch(() => undefined);
      }
    });
    const timer = setInterval(() => {
      resume(false).catch(() => undefined);
    }, FOREGROUND_POLL_INTERVAL_MILLISECONDS);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [enabled, resume]);

  const checkNow = useCallback(() => {
    if (confirmationRef.current !== null) {
      setMessage('已有下载完成的更新包，请先点「立即安装」或「稍后再说」。');
      return;
    }
    resume(true).catch(error => {
      setMessage(error instanceof Error ? error.message : '检查更新失败');
    });
  }, [resume]);

  /** 手动下载与自动下载共用同一条链路：下完同样停在待确认，不自动安装。 */
  const downloadNow = useCallback(() => {
    const target = releaseRef.current;
    if (
      target === null ||
      busyRef.current ||
      confirmationRef.current !== null
    ) {
      return;
    }
    busyRef.current = true;
    setPhase('downloading');
    setProgressPercent(0);
    downloadApplicationUpdate(target, progress => {
      setProgressPercent(toProgressPercent(progress));
    })
      .then(result => {
        applyDownloadResult(result, target);
      })
      .catch(error => {
        setPhase('failed');
        setMessage(error instanceof Error ? error.message : '下载失败');
      })
      .finally(() => {
        busyRef.current = false;
      });
  }, [applyDownloadResult]);

  /** 只有这个动作会调用 installApk；它会重新校验 SHA-256 并检查安装权限。 */
  const confirmInstall = useCallback(() => {
    const target = confirmationRef.current;
    if (target === null || busyRef.current) {
      return;
    }
    busyRef.current = true;
    setPhase('installing');
    setMessage(null);
    installDownloadedApplicationUpdate(target)
      .then(result => {
        const summary = describeInstallationResult(result);
        setPhase(summary.phase);
        setMessage(summary.message);
        if (
          result.status === 'installed' ||
          result.status === 'checksum-mismatch' ||
          result.status === 'download-failed'
        ) {
          setCurrentConfirmation(null);
        }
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
  }, [setCurrentConfirmation, setCurrentRelease]);

  /** 「稍后再说」只清内存状态：APK 仍在磁盘，不会自动安装，也不会立刻重新下载。 */
  const dismissConfirmation = useCallback(() => {
    const target = confirmationRef.current;
    if (target === null) {
      return;
    }
    setCurrentConfirmation(null);
    setPhase('idle');
    setMessage(
      `${target.release.versionName} 更新包已保留在本机，暂不安装。之后可在「立即检查 GitHub 最新版本」或「下载更新包」后重新确认；退出 App 不会自动安装。`,
    );
  }, [setCurrentConfirmation]);

  const skipRelease = useCallback(() => {
    const target = releaseRef.current;
    if (target === null) {
      return;
    }
    skipAutomaticReleaseVersion(target.versionCode);
    setCurrentConfirmation(null);
    setCurrentRelease(null);
    setPhase('idle');
    setProgressPercent(null);
    setMessage(`已跳过 ${target.versionName}，出现更高版本时仍会提醒`);
  }, [setCurrentConfirmation, setCurrentRelease]);

  return {
    phase,
    message,
    release,
    progressPercent,
    isBusy:
      phase === 'checking' ||
      phase === 'downloading' ||
      phase === 'installing',
    pendingConfirmation,
    checkNow,
    downloadNow,
    confirmInstall,
    dismissConfirmation,
    skipRelease,
  };
}
