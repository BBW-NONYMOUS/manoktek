import { Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { useTheme, type TypographyVariant } from '@/theme';

export interface TextProps extends RNTextProps {
  variant?: TypographyVariant;
  /** Palette key for the color, or any explicit color string. */
  color?: 'text' | 'textMuted' | 'primary' | 'onPrimary' | (string & {});
  align?: 'left' | 'center' | 'right';
}

/** Themed text. Font scaling stays on (accessibility); huge readings are capped to keep layouts intact. */
export function Text({ variant = 'body', color = 'text', align, style, ...rest }: TextProps) {
  const { colors, typography } = useTheme();
  const resolved = color in colors ? (colors[color as keyof typeof colors] as string) : color;
  return (
    <RNText
      maxFontSizeMultiplier={variant === 'reading' ? 1.4 : 2}
      {...rest}
      style={[typography[variant], { color: resolved }, align ? { textAlign: align } : null, style]}
    />
  );
}
