const STRICT_CONNECT_SRC = "connect-src 'self' https: wss: ws: blob: data:";

function parseExactLocalLoopbackOrigin(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:') return null;
    if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') return null;
    if (!parsed.port || !/^\d+$/.test(parsed.port)) return null;
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
    return `${parsed.protocol}//${parsed.hostname}:${portNum}`;
  } catch {
    return null;
  }
}

export function isVerifiedDevelopmentMode(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (env.NODE_ENV !== 'development') return false;

  const appEnv = (env.APP_ENV || '').trim().toLowerCase();
  const viteAppEnv = (env.VITE_APP_ENV || '').trim().toLowerCase();

  // Fail closed if any environment marker indicates production or an unexpected non-dev mode
  if (appEnv && appEnv !== 'dev' && appEnv !== 'development') return false;
  if (viteAppEnv && viteAppEnv !== 'dev' && viteAppEnv !== 'development') return false;

  return true;
}

export function buildServerConnectSrc(
  port: number,
  env: Record<string, string | undefined> = process.env
): string {
  if (!isVerifiedDevelopmentMode(env)) {
    return STRICT_CONNECT_SRC;
  }

  const safePort = Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 3000;
  const localOrigins = new Set<string>([
    `http://localhost:${safePort}`,
    `http://127.0.0.1:${safePort}`,
  ]);

  const configuredApiOrigin = parseExactLocalLoopbackOrigin(env.VITE_API_BASE_URL);
  if (configuredApiOrigin) {
    localOrigins.add(configuredApiOrigin);
  }

  return `connect-src 'self' ${Array.from(localOrigins).join(' ')} https: wss: ws: blob: data:`;
}

export function buildServerCspHeader(
  port: number,
  env: Record<string, string | undefined> = process.env
): string {
  return (
    "default-src 'self' https: data: blob:; " +
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https:; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https:; " +
    "font-src 'self' data: https://fonts.gstatic.com https:; " +
    "img-src 'self' data: blob: https:; " +
    `${buildServerConnectSrc(port, env)}; ` +
    "media-src 'self' data: blob: https:; " +
    "frame-src 'self' https:; " +
    "frame-ancestors 'self' https: http:;"
  );
}
