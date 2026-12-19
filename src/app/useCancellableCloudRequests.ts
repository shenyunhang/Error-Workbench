import { useCallback, useEffect, useRef } from 'react';
import { buildCloudRequestOptions } from '../feature/artificial_intelligence/cloudConfiguration';
import type { CloudRequestOptions } from '../feature/artificial_intelligence/types';

/**
 * 纯文本云端动作（诊断、分步解析、生成变式题）不需要识别图片那么长的等待：
 * 沿用识别超时会让用户卡在 30-180 秒且无法取消。这里统一给一个较短上限，
 * 在页面卸载时 abort 所有在途请求，配合 isMounted() 避免卸载后 setState。
 */
export const TEXT_CLOUD_REQUEST_TIMEOUT_MILLISECONDS = 45_000;

export interface CancellableCloudRequests {
  runTextCloudRequest: <Result>(
    work: (options: CloudRequestOptions) => Promise<Result>,
  ) => Promise<Result>;
  isMounted: () => boolean;
  cancelAll: () => void;
}

export function useCancellableCloudRequests(): CancellableCloudRequests {
  const controllersRef = useRef<Set<AbortController>>(new Set());
  const isMountedRef = useRef(true);

  useEffect(
    () => () => {
      isMountedRef.current = false;
      for (const controller of controllersRef.current) {
        controller.abort();
      }
      controllersRef.current.clear();
    },
    [],
  );

  const isMounted = useCallback(() => isMountedRef.current, []);

  const cancelAll = useCallback(() => {
    for (const controller of controllersRef.current) {
      controller.abort();
    }
    controllersRef.current.clear();
  }, []);

  const runTextCloudRequest = useCallback(
    async <Result>(
      work: (options: CloudRequestOptions) => Promise<Result>,
    ): Promise<Result> => {
      const controller = new AbortController();
      controllersRef.current.add(controller);
      try {
        const options = await buildCloudRequestOptions(
          controller.signal,
          TEXT_CLOUD_REQUEST_TIMEOUT_MILLISECONDS,
        );
        return await work(options);
      } finally {
        controllersRef.current.delete(controller);
      }
    },
    [],
  );

  return { runTextCloudRequest, isMounted, cancelAll };
}
