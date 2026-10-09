import { StyleSheet, View, type ViewProps } from 'react-native';

import { elevation, makeStyles } from '@/theme';

interface CardProps extends ViewProps {
  padded?: boolean;
  muted?: boolean;
  /** Figma corner styles: pill (dashboard readings), section (settings), tile (default) */
  shape?: 'pill' | 'section' | 'tile';
  /** Drop shadow, as on the dashboard reading cards */
  elevated?: boolean;
}

/** Peach card with the orange outline used throughout the Figma design. */
export function Card({ padded = true, muted, shape = 'tile', elevated, style, ...rest }: CardProps) {
  const styles = useStyles();
  return (
    <View
      style={[
        styles.card,
        styles[shape],
        padded && styles.padded,
        muted && styles.muted,
        elevated && styles.elevated,
        style,
      ]}
      {...rest}
    />
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    card: {
      backgroundColor: t.colors.surface,
      borderWidth: 1,
      borderColor: t.colors.border,
    },
    pill: { borderRadius: t.radius.pill },
    section: { borderRadius: t.radius.xl },
    tile: { borderRadius: t.radius.lg },
    padded: { padding: t.spacing.lg },
    muted: { backgroundColor: t.colors.surfaceMuted },
    elevated: elevation,
  }),
);
