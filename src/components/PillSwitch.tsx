import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Pressable, StyleSheet } from 'react-native';

import { usePreferences } from '@/store/preferences';
import { elevation, makeStyles, useTheme } from '@/theme';

import { Icon } from './Icon';

interface PillSwitchProps {
  value: boolean;
  onChange: (next: boolean) => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
  disabled?: boolean;
  busy?: boolean;
}

const TRACK_W = 64;
const TRACK_H = 34;
const KNOB = 28;
const PAD = (TRACK_H - KNOB) / 2;
const TRAVEL = TRACK_W - KNOB - PAD * 2;

/** True when the phone asks for less motion (Settings › Accessibility › Remove animations). */
function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((r) => !cancelled && setReduce(r))
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);
  return reduce;
}

/**
 * On/off switch: a pill track that fills green when ON, with a raised knob
 * that slides across and shows ✓ / ✕ so the state never relies on colour
 * alone. Gives a light haptic tick (when Vibration is on) and squeezes the
 * knob while pressed. The touch area is padded to 48dp.
 */
export function PillSwitch({
  value,
  onChange,
  accessibilityLabel,
  accessibilityHint,
  disabled,
  busy,
}: PillSwitchProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const [progress] = useState(() => new Animated.Value(value ? 1 : 0));
  const [press] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const anim = reduceMotion
      ? Animated.timing(progress, { toValue: value ? 1 : 0, duration: 0, useNativeDriver: true })
      : Animated.spring(progress, { toValue: value ? 1 : 0, useNativeDriver: true, speed: 18, bounciness: 6 });
    anim.start();
    return () => anim.stop();
  }, [value, reduceMotion, progress]);

  const squeeze = (to: number) => {
    if (reduceMotion) return;
    Animated.timing(press, { toValue: to, duration: 90, useNativeDriver: true }).start();
  };

  const toggle = () => {
    if (usePreferences.getState().vibrate) void Haptics.selectionAsync().catch(() => undefined);
    onChange(!value);
  };

  const translateX = progress.interpolate({ inputRange: [0, 1], outputRange: [0, TRAVEL] });
  const scale = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.88] });

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ checked: value, disabled: !!disabled, busy: !!busy }}
      disabled={disabled}
      onPress={toggle}
      onPressIn={() => squeeze(1)}
      onPressOut={() => squeeze(0)}
      hitSlop={7}
      style={[styles.track, disabled && styles.disabled]}
    >
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.fill, { opacity: progress }]} />
      <Animated.View pointerEvents="none" style={[styles.knob, { transform: [{ translateX }, { scale }] }]}>
        {busy ? (
          <ActivityIndicator size="small" color={colors.text} />
        ) : (
          <Icon
            name={value ? 'check-bold' : 'close-thick'}
            size={16}
            color={value ? colors.toggle.on : colors.textMuted}
          />
        )}
      </Animated.View>
    </Pressable>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    track: {
      width: TRACK_W,
      height: TRACK_H,
      borderRadius: TRACK_H / 2,
      padding: PAD - 1,
      borderWidth: 1,
      borderColor: t.colors.toggle.outline,
      backgroundColor: t.colors.toggle.off,
      justifyContent: 'center',
    },
    fill: { backgroundColor: t.colors.toggle.on, borderRadius: TRACK_H / 2 - 1 },
    knob: {
      width: KNOB,
      height: KNOB,
      borderRadius: KNOB / 2,
      backgroundColor: t.colors.toggle.knob,
      alignItems: 'center',
      justifyContent: 'center',
      ...elevation,
      shadowOpacity: 0.2,
      shadowRadius: 2,
      shadowOffset: { width: 0, height: 1 },
      elevation: 2,
    },
    disabled: { opacity: 0.45 },
  }),
);
