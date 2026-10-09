import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useT } from '@/i18n';
import { fonts, makeStyles, useTheme } from '@/theme';

import { Icon } from './Icon';
import { Text } from './Text';

interface AccordionProps {
  title: string;
  children: ReactNode;
  initiallyOpen?: boolean;
}

/** Figma FAQ section: bold Open Sans title with a chevron; tap to show the answers. */
export function Accordion({ title, children, initiallyOpen = false }: AccordionProps) {
  const t = useT();
  const styles = useStyles();
  const { colors } = useTheme();
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        accessibilityHint={open ? t('faq.collapse', { section: title }) : t('faq.expand', { section: title })}
        style={styles.header}
      >
        <Text variant="subheading" style={styles.flex}>
          {title}
        </Text>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={30} color={colors.text} />
      </Pressable>
      {open ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
}

/** One FAQ bullet, optionally indented one level. */
export function Bullet({ children, level = 0 }: { children: ReactNode; level?: 0 | 1 }) {
  const styles = useStyles();
  return (
    <View style={[styles.bullet, level === 1 && styles.indent]}>
      <Text style={styles.dot}>•</Text>
      <Text style={styles.answer}>{children}</Text>
    </View>
  );
}

const useStyles = makeStyles((t) =>
  StyleSheet.create({
    wrap: { gap: t.spacing.xs },
    header: { flexDirection: 'row', alignItems: 'center', minHeight: t.touchTarget, gap: t.spacing.sm },
    flex: { flex: 1 },
    body: { gap: t.spacing.xs, paddingRight: t.spacing.sm },
    bullet: { flexDirection: 'row', gap: t.spacing.sm, paddingLeft: t.spacing.md },
    indent: { paddingLeft: t.spacing.xxl },
    dot: { fontSize: 18, lineHeight: 25 },
    answer: { flex: 1, fontFamily: fonts.uiLightItalic, fontSize: 18, lineHeight: 25 },
  }),
);
