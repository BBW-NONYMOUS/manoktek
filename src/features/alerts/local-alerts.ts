/**
 * Alerts for a sensor connected directly over Bluetooth (no registered node).
 *
 * Such a sensor has no server alerts, so every risk pop-up raised from its
 * live samples is saved here instead: it then shows in Alerts, Recent
 * Notifications and the alert detail screen, and can be acknowledged, like a
 * saved server alert. Ids are negative so they never collide with server ids.
 * Kept per signed-in user on this phone only.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { AlertWithNode } from '@/data/types';

import type { RiskEvent } from './risk-events';

const KEEP = 500;
const KEEP_MS = 90 * 24 * 60 * 60_000;

/** A device id that belongs to a sensor connected directly over Bluetooth. */
export const isDirectDevice = (deviceId: string) => deviceId.startsWith('direct:');
export const isLocalAlertId = (id: number) => id < 0;

interface LocalAlertsState {
  /** Newest first */
  alerts: AlertWithNode[];
  lastId: number;
  add: (event: RiskEvent, ownerId: string, message: string, now?: number) => number;
  acknowledge: (id: number, ownerId: string | null, now?: number) => void;
}

export const useLocalAlertStore = create<LocalAlertsState>()(
  persist(
    (set, get) => ({
      alerts: [],
      lastId: 0,
      add: (event, ownerId, message, now = Date.now()) => {
        const id = get().lastId - 1;
        const at = new Date(now).toISOString();
        const alert: AlertWithNode = {
          id,
          device_id: event.deviceId,
          user_id: ownerId,
          dht_reading_id: null,
          ammonia_reading_id: null,
          parameter: event.parameter,
          risk_level: event.level,
          alert_type: event.alertType,
          is_critical: event.isCritical,
          observed_value: event.value,
          message,
          status: 'unread',
          device_ref: null,
          pushed_at: null,
          acknowledged_at: null,
          acknowledged_by: null,
          created_at: event.detectedAt,
          updated_at: at,
          node_location: event.location,
          device_name: null,
          house_name: event.houseName,
        };
        set((s) => ({
          lastId: id,
          alerts: [alert, ...s.alerts].filter((a) => now - Date.parse(a.created_at) < KEEP_MS).slice(0, KEEP),
        }));
        return id;
      },
      acknowledge: (id, ownerId, now = Date.now()) => {
        const at = new Date(now).toISOString();
        set((s) => ({
          alerts: s.alerts.map((a) =>
            a.id === id && a.status === 'unread'
              ? { ...a, status: 'acknowledged', acknowledged_at: at, acknowledged_by: ownerId, updated_at: at }
              : a,
          ),
        }));
      },
    }),
    {
      name: 'manoktek.local-alerts',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ alerts, lastId }) => ({ alerts, lastId }),
    },
  ),
);

/** This user's direct-sensor alerts, newest first. */
export function localAlertsFor(ownerId: string | null | undefined): AlertWithNode[] {
  if (!ownerId) return [];
  return useLocalAlertStore.getState().alerts.filter((a) => a.user_id === ownerId);
}

/** Only the signed-in user's alert: another account on this phone must not see it. */
export function getLocalAlert(id: number, ownerId: string | null | undefined): AlertWithNode | null {
  return localAlertsFor(ownerId).find((a) => a.id === id) ?? null;
}

/** Server alerts and this user's direct-sensor alerts in one list, newest first. */
export function mergeAlerts(server: readonly AlertWithNode[], local: readonly AlertWithNode[]): AlertWithNode[] {
  if (local.length === 0) return [...server];
  return [...server, ...local].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
}
