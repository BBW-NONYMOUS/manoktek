import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';

import { useTheme } from '@/theme';

/**
 * Soft peach blobs behind the About and Help screens (Figma: four blurred
 * ellipses). Drawn once with radial gradients; purely decorative.
 */
export function GlowBackground() {
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const [a, b] = colors.glow;
  const blobs = [
    { cx: width * 0.75, cy: height * 0.03, color: a },
    { cx: width * 0.0, cy: height * 0.31, color: b },
    { cx: width * 0.9, cy: height * 0.66, color: a },
    { cx: width * 0.08, cy: height * 1.0, color: b },
  ];
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={width} height={height}>
        <Defs>
          {blobs.map((blob, i) => (
            <RadialGradient key={i} id={`glow${i}`} cx="50%" cy="50%" rx="50%" ry="50%">
              <Stop offset="0" stopColor={blob.color} stopOpacity={0.95} />
              <Stop offset="1" stopColor={blob.color} stopOpacity={0} />
            </RadialGradient>
          ))}
        </Defs>
        {blobs.map((blob, i) => (
          <Ellipse key={i} cx={blob.cx} cy={blob.cy} rx={width * 0.85} ry={width * 0.7} fill={`url(#glow${i})`} />
        ))}
      </Svg>
    </View>
  );
}
