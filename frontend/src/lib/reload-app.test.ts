import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Tests for the PWA "Reload app" escape hatch. Each stage is mocked
 * independently so we can assert both the happy path (all stages run,
 * reload happens last) and the degraded paths (a failing stage never
 * prevents the reload — the reload is the part that must always run).
 */

const unregisterMock = vi.fn().mockResolvedValue(undefined);
const cachesKeysMock = vi.fn().mockResolvedValue(['vesperiki-v1.4']);
const cachesDeleteMock = vi.fn().mockResolvedValue(true);
const reloadMock = vi.fn();

// Peek into the module registry to controll navigator/caches per test.
type Registry = {
  sw: boolean;
  caches: boolean;
  swFail: boolean;
  cachesFail: boolean;
  peekSource: unknown;
  runMock: ReturnType<typeof vi.fn>;
};

function stubGlobals(reg: Partial<Registry>) {
  const runMock = reg.runMock ?? vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('location', { reload: reloadMock });
  const nav = {
    serviceWorker: reg.sw
      ? {
          getRegistrations: vi
            .fn()
            .mockImplementation(() =>
              reg.swFail ? Promise.reject(new Error('sw boom')) : Promise.resolve([{ unregister: unregisterMock }]),
            ),
        }
      : undefined,
  };
  vi.stubGlobal('navigator', nav);
  const cachesObj = reg.caches
    ? {
        keys: vi.fn().mockImplementation(() => (reg.cachesFail ? Promise.reject(new Error('cache boom')) : cachesKeysMock())),
        delete: cachesDeleteMock,
      }
    : undefined;
  // `caches` is a global, not on navigator.
  (globalThis as Record<string, unknown>).caches = cachesObj;

  vi.doMock('./data-source', () => ({
    peekActiveWasmSource: () =>
      'peekSource' in reg ? reg.peekSource : { resetSyncCursor: runMock },
  }));
  return { runMock };
}

async function loadReloadApp() {
  const mod = await import('./reload-app');
  return mod.reloadApp;
}

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  unregisterMock.mockClear();
  cachesKeysMock.mockClear();
  cachesDeleteMock.mockClear();
  reloadMock.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('reloadApp', () => {
  it('unregisters SWs, wipes caches, resets the sync cursor, then reloads', async () => {
    const { runMock } = stubGlobals({ sw: true, caches: true });
    const reloadApp = await loadReloadApp();
    await reloadApp();
    expect(unregisterMock).toHaveBeenCalledTimes(1);
    expect(cachesDeleteMock).toHaveBeenCalledWith('vesperiki-v1.4');
    expect(runMock).toHaveBeenCalledTimes(1);
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('still reloads when the service worker layer throws', async () => {
    stubGlobals({ sw: true, caches: true, swFail: true });
    const reloadApp = await loadReloadApp();
    await reloadApp();
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('still reloads when the cache layer throws', async () => {
    stubGlobals({ sw: true, caches: true, cachesFail: true });
    const reloadApp = await loadReloadApp();
    await reloadApp();
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('skips the cursor reset when no WASM source is booted and still reloads', async () => {
    const { runMock } = stubGlobals({ sw: true, caches: true, peekSource: null });
    const reloadApp = await loadReloadApp();
    await reloadApp();
    expect(runMock).not.toHaveBeenCalled();
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('still reloads when the cursor reset throws', async () => {
    const runMock = vi.fn().mockRejectedValue(new Error('db boom'));
    stubGlobals({ sw: true, caches: true, runMock });
    const reloadApp = await loadReloadApp();
    await reloadApp();
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('handles missing SW/cache APIs entirely (jsdom-like env)', async () => {
    stubGlobals({ sw: false, caches: false });
    const reloadApp = await loadReloadApp();
    await reloadApp();
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });
});
