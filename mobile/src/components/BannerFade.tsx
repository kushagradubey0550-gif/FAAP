import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';
import { useColors } from '../theme';

/** Fades a banner image into the page background (darkened top keeps the back button readable). */
export function BannerFade() {
  const c = useColors();
  return (
    <LinearGradient
      colors={['rgba(13,15,20,0.55)', 'rgba(13,15,20,0)', `${c.bg}66`, c.bg]}
      locations={[0, 0.3, 0.7, 1]}
      style={StyleSheet.absoluteFill}
    />
  );
}
