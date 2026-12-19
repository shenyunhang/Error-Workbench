/**
 * 用户可见的云端失败文案。底层 fetch / XMLHttpRequest 抛出的原文多是
 * "Network request failed"、"AbortError" 之类的开发信息，直接显示既看不懂
 * 也不知道下一步做什么，这里统一换成能照着做的中文短句。
 */
export function describeNetworkFailure(error: unknown): string {
  const raw = error instanceof Error ? error.message : '';
  const lowered = raw.toLowerCase();
  if (lowered.includes('network request failed') || lowered.includes('failed to fetch')) {
    return '连不上云端：请检查 WiFi 或移动数据，确认能打开网页后再试';
  }
  if (lowered.includes('timeout') || lowered.includes('timed out')) {
    return '连接云端超时：换个网络稍后重试，或到「设置 → 识别超时」调长';
  }
  if (lowered.includes('abort')) {
    return '请求已中断，可以重新发起';
  }
  if (lowered.includes('ssl') || lowered.includes('certificate')) {
    return '与云端的安全连接没建立起来：检查手机时间是否正确，或换个网络再试';
  }
  return '云端服务暂时连不上，请检查网络后重试';
}

/** 取消发生在上传阶段还是识别阶段，回退到手动录入时说清楚照片有没有发完。 */
export function describeCancelledCloudRequest(
  hasImage: boolean,
  uploadCompleted: boolean,
): string {
  if (!hasImage) {
    return '已取消，未写入任何题目';
  }
  return uploadCompleted
    ? '已取消识别，照片已上传但结果不会写入题目'
    : '已取消识别，照片还没上传完，未写入任何题目';
}
