/**
 * minLoading.js — loading 至少保持 minMs 毫秒
 * 快速请求（几毫秒完成）时避免按钮 spinner 一闪而过导致撑大/缩小跳动
 */
export const runWithMinLoading = async (loadingRef, fn, minMs = 400) => {
  loadingRef.value = true;
  const start = Date.now();
  try {
    await fn();
  } finally {
    const elapsed = Date.now() - start;
    if (elapsed < minMs) await new Promise((r) => setTimeout(r, minMs - elapsed));
    loadingRef.value = false;
  }
};
