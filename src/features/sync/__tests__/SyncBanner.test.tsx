import { fireEvent, render, screen } from '@testing-library/react-native';

import { useSyncStatus } from '@/offline/status';
import { useConnection } from '@/store/connection';

import { SyncBanner } from '../SyncBanner';

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a) } }));

beforeEach(() => {
  mockPush.mockReset();
  useConnection.setState({ online: true, realtime: true });
  useSyncStatus.setState({ pending: 0, issues: 0, lastSyncAt: null, syncing: false });
});

describe('SyncBanner', () => {
  it('shows nothing when online and everything is synced', () => {
    render(<SyncBanner />);
    expect(screen.toJSON()).toBeNull();
  });

  it('offline: says the data is from the last sync', () => {
    useConnection.setState({ online: false });
    useSyncStatus.setState({ lastSyncAt: '2026-10-08T06:32:00Z' }); // 2:32 PM in Manila
    render(<SyncBanner />);
    expect(screen.getByText('No internet — showing data from 2:32 PM')).toBeTruthy();
  });

  it('counts changes waiting to sync (singular and plural)', () => {
    useSyncStatus.setState({ pending: 1 });
    const { rerender } = render(<SyncBanner />);
    expect(screen.getByText('1 change waiting to sync')).toBeTruthy();
    useSyncStatus.setState({ pending: 3 });
    rerender(<SyncBanner />);
    expect(screen.getByText('3 changes waiting to sync')).toBeTruthy();
  });

  it('changes that were not synced open the Sync issues screen', () => {
    useSyncStatus.setState({ issues: 2 });
    render(<SyncBanner />);
    fireEvent.press(screen.getByRole('button', { name: '2 changes were not synced — tap to review' }));
    expect(mockPush).toHaveBeenCalledWith('/sync-issues');
  });
});
