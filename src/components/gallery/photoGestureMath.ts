export const LIGHTBOX_MIN_SCALE = 1;
export const LIGHTBOX_MAX_SCALE = 3.5;
export const LIGHTBOX_DOUBLE_TAP_SCALE = 2.25;
export const LIGHTBOX_SLIDE_GAP_PX = 20;
export const LIGHTBOX_SNAP_DURATION_MS = 220;

export interface GesturePoint {
  x: number;
  y: number;
}

export function getPointDistance(a: GesturePoint, b: GesturePoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function getPointMidpoint(a: GesturePoint, b: GesturePoint): GesturePoint {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  };
}

export function clampLightboxPan(
  x: number,
  y: number,
  scale: number,
  stageWidth: number,
  stageHeight: number,
  imgWidth: number,
  imgHeight: number
): GesturePoint {
  if (scale <= 1.02) return { x: 0, y: 0 };
  const maxPanX = Math.max(0, (imgWidth * scale - stageWidth) / 2);
  const maxPanY = Math.max(0, (imgHeight * scale - stageHeight) / 2);
  return {
    x: Math.max(-maxPanX, Math.min(maxPanX, x)) || 0,
    y: Math.max(-maxPanY, Math.min(maxPanY, y)) || 0,
  };
}

export function computeSwipeDragX(
  rawDx: number,
  currentIndex: number,
  total: number
): number {
  const atFirstEdge = currentIndex <= 0 && rawDx > 0;
  const atLastEdge = currentIndex >= total - 1 && rawDx < 0;
  if (total <= 1 || atFirstEdge || atLastEdge) {
    return rawDx * 0.26;
  }
  return rawDx;
}

export function resolveSwipeOutcome(params: {
  dx: number;
  velocityX: number;
  stageWidth: number;
  currentIndex: number;
  total: number;
  scale: number;
  cancelled?: boolean;
}): -1 | 0 | 1 {
  const { dx, velocityX, stageWidth, currentIndex, total, scale, cancelled } = params;
  if (cancelled || total <= 1 || scale > 1.02) return 0;

  const distanceThreshold = Math.min(72, Math.max(40, stageWidth * 0.2));
  const isQuickFlick = Math.abs(velocityX) > 0.35 && Math.abs(dx) > 18;
  const shouldCommit = Math.abs(dx) > distanceThreshold || isQuickFlick;

  if (!shouldCommit) return 0;
  if (dx < 0 && currentIndex < total - 1) return 1;
  if (dx > 0 && currentIndex > 0) return -1;
  return 0;
}

export function computePinchTransform(params: {
  startDist: number;
  currentDist: number;
  startScale: number;
  startPan: GesturePoint;
  startMid: GesturePoint;
  currentMid: GesturePoint;
  stageCenter: GesturePoint;
  stageWidth: number;
  stageHeight: number;
  imgWidth: number;
  imgHeight: number;
}): { scale: number; pan: GesturePoint } {
  const safeStartDist = Math.max(10, params.startDist);
  const safeCurrentDist = Math.max(10, params.currentDist);
  const nextScale = Math.max(
    LIGHTBOX_MIN_SCALE,
    Math.min(LIGHTBOX_MAX_SCALE, params.startScale * (safeCurrentDist / safeStartDist))
  );

  if (nextScale <= 1.02) {
    return { scale: 1, pan: { x: 0, y: 0 } };
  }

  const scaleRatio = nextScale / Math.max(0.01, params.startScale);
  const dxMid = params.currentMid.x - params.startMid.x;
  const dyMid = params.currentMid.y - params.startMid.y;
  const focalX = params.startMid.x - params.stageCenter.x;
  const focalY = params.startMid.y - params.stageCenter.y;
  const rawPanX = params.startPan.x * scaleRatio + focalX * (1 - scaleRatio) + dxMid;
  const rawPanY = params.startPan.y * scaleRatio + focalY * (1 - scaleRatio) + dyMid;

  return {
    scale: nextScale,
    pan: clampLightboxPan(
      rawPanX,
      rawPanY,
      nextScale,
      params.stageWidth,
      params.stageHeight,
      params.imgWidth,
      params.imgHeight
    ),
  };
}
