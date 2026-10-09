import { forwardRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { elevation, makeStyles, useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

interface TextFieldProps extends TextInputProps {
  label: string;
  error?: string;
  hint?: string;
  /** Adds a show/hide toggle for passwords */
  secureToggle?: { show: string; hide: string };
  /** Icon at the right end of the pill (Figma: profile, @, phone, lock) */
  trailingIcon?: IconName;
  /** Show the label only as the placeholder (auth screens). TalkBack still reads it. */
  hideLabel?: boolean;
}

/** Figma pill input: peach fill, fully rounded, drop shadow. Error text is read out by TalkBack. */
export const TextField = forwardRef<TextInputInstance, TextFieldProps>(function TextField(
  { label, error, hint, secureToggle, secureTextEntry, trailingIcon, hideLabel, placeholder, style, ...rest },
  ref,
) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [hidden, setHidden] = useState(!!secureTextEntry);

  return (
    <View style={styles.wrap}>
      {hideLabel ? null : (
        <Text variant="label" style={styles.label}>
          {label}
        </Text>
      )}
      <View style={[styles.inputRow, error ? { borderColor: colors.risk.high.solid, borderWidth: 2 } : null]}>
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          placeholder={placeholder ?? (hideLabel ? label : undefined)}
          placeholderTextColor={colors.placeholder}
          secureTextEntry={hidden}
          style={[styles.input, style]}
          {...rest}
        />
        {secureToggle ? (
          <Pressable
            onPress={() => setHidden((h) => !h)}
            accessibilityRole="button"
            accessibilityLabel={hidden ? secureToggle.show : secureToggle.hide}
            style={styles.iconButton}
            hitSlop={8}
          >
            <Icon name={hidden ? 'eye-off-outline' : 'eye-outline'} size={22} color={colors.placeholder} />
          </Pressable>
        ) : null}
        {trailingIcon ? (
          <View style={styles.trailing}>
            <Icon name={trailingIcon} size={24} color={colors.text} />
          </View>
        ) : null}
      </View>
      {error ? (
        <Text variant="caption" color={colors.risk.high.fg} accessibilityLiveRegion="polite" style={styles.label}>
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" color="textMuted" style={styles.label}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
});

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    wrap: { gap: t.spacing.xs },
    label: { marginLeft: t.spacing.lg },
    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 66,
      borderRadius: t.radius.pill,
      backgroundColor: t.colors.surface,
      paddingLeft: t.spacing.xl,
      paddingRight: t.spacing.lg,
      ...elevation,
    },
    input: { flex: 1, fontFamily: t.typography.body.fontFamily, fontSize: 18, color: t.colors.text, minHeight: 56 },
    iconButton: { width: 40, height: 48, alignItems: 'center', justifyContent: 'center' },
    trailing: { width: 32, alignItems: 'center' },
  }),
);
