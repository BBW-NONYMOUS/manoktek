/**
 * The native session against a fake react-native-ble-plx that behaves like the
 * real one where it matters: removing a monitor makes its listener fire with an
 * OperationCancelled error, a moment later.
 */
type Listener = (error: { errorCode: number; message: string } | null, value: unknown) => void;

const CANCELLED = 2;

class FakeManager {
  monitors: { listener: Listener; removed: boolean }[] = [];
  disconnectListeners: Listener[] = [];
  cancelled: string[] = [];
  pendingConnect: { resolve: () => void } | null = null;
  holdConnect = false;

  onStateChange() {
    return { remove: () => undefined };
  }
  startDeviceScan() {
    return Promise.resolve();
  }
  stopDeviceScan() {
    return Promise.resolve();
  }
  isDeviceConnected() {
    return Promise.resolve(false);
  }
  connectToDevice() {
    if (!this.holdConnect) return Promise.resolve({});
    return new Promise<object>((resolve) => {
      this.pendingConnect = { resolve: () => resolve({}) };
    });
  }
  discoverAllServicesAndCharacteristicsForDevice() {
    return Promise.resolve({});
  }
  onDeviceDisconnected(_id: string, listener: Listener) {
    this.disconnectListeners.push(listener);
    return { remove: () => undefined };
  }
  monitorCharacteristicForDevice(_id: string, _s: string, _c: string, listener: Listener) {
    const m = { listener, removed: false };
    this.monitors.push(m);
    return {
      remove: () => {
        if (m.removed) return;
        m.removed = true;
        setTimeout(() => listener({ errorCode: CANCELLED, message: 'Operation was cancelled' }, null), 0);
      },
    };
  }
  cancelDeviceConnection(id: string) {
    this.cancelled.push(id);
    return Promise.resolve({});
  }
}

let mockManager: FakeManager;
jest.mock('react-native-ble-plx', () => ({
  BleManager: jest.fn(() => mockManager),
  BleErrorCode: { OperationCancelled: 2 },
  State: { PoweredOn: 'PoweredOn', PoweredOff: 'PoweredOff', Unauthorized: 'Unauthorized', Unsupported: 'Unsupported' },
}));

type Session = typeof import('../session.native');

function load(withNativeModule = true): Session['bleSession'] {
  mockManager = new FakeManager();
  let session!: Session['bleSession'];
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- per-test module state
    const rn = require('react-native');
    rn.NativeModules.BlePlx = withNativeModule ? {} : undefined;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- per-test module state
    session = require('../session.native').bleSession;
  });
  return session;
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const ch = (text: string) => ({ value: btoa(text) });

describe('native Bluetooth session', () => {
  it('a cancelled monitor from an earlier connection does not report a lost link', async () => {
    const session = load();
    const lost1 = jest.fn();
    const lost2 = jest.fn();
    const msg2 = jest.fn();
    await session.connect('AA', jest.fn(), lost1);
    await session.connect('AA', msg2, lost2);
    await tick();
    expect(lost1).not.toHaveBeenCalled();
    expect(lost2).not.toHaveBeenCalled();
    mockManager.monitors[1].listener(null, ch('{"t":1}'));
    expect(msg2).toHaveBeenCalledTimes(1);
  });

  it('disconnect while a connection is pending cancels it and nothing subscribes', async () => {
    const session = load();
    mockManager.holdConnect = true;
    const connecting = session.connect('AA', jest.fn(), jest.fn());
    await tick();
    await session.disconnect();
    expect(mockManager.cancelled).toContain('AA');
    mockManager.pendingConnect!.resolve();
    await expect(connecting).rejects.toThrow();
    expect(mockManager.monitors).toHaveLength(0);
  });

  it('a monitor error closes the connection and reports the loss once', async () => {
    const session = load();
    const lost = jest.fn();
    await session.connect('AA', jest.fn(), lost);
    mockManager.monitors[0].listener({ errorCode: 401, message: 'Characteristic not found' }, null);
    mockManager.disconnectListeners[0](null, null);
    await tick();
    expect(lost).toHaveBeenCalledTimes(1);
    expect(mockManager.cancelled).toContain('AA');
  });

  it('without the native module (Expo Go) Bluetooth is unavailable and nothing is created', () => {
    const session = load(false);
    expect(session.available).toBe(false);
    expect(() => session.onRadio(jest.fn())()).not.toThrow();
  });
});
