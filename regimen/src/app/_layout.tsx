import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, useFonts } from '@expo-google-fonts/inter';
import { Slot, usePathname, router, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { installErrorReporting, reportError } from '@/lib/errors';
import AuthScreen from '@/screens/AuthScreen';
import { Shell } from '@/screens/Shell';
import { boot, getState, useUI } from '@/store/store';
import { Btn, Muted, T } from '@/ui/kit';
import { initAppearance, useAppearance } from '@/ui/appearance';
import { C } from '@/ui/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});
installErrorReporting();

/** Shown instead of a blank screen if a screen crashes. The error is reported, and "Try again" re-renders. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => { reportError('render', error); }, [error]);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, backgroundColor: C.bg }}>
      <T size={17} w={500}>Something went wrong</T>
      <Muted size={13} style={{ textAlign: 'center', maxWidth: 360 }}>Sorry about that. We've been told about it automatically. Your data is safe.</Muted>
      <Btn variant="primary" title="Try again" onPress={retry} />
    </View>
  );
}

export default function RootLayout() {
  const [fonts] = useFonts({
    Inter_400Regular, Inter_500Medium, Inter_600SemiBold,
    ArchivoCondensed_800: require('../../assets/fonts/Archivo-Condensed-ExtraBold.ttf'),
    ArchivoNarrow_800: require('../../assets/fonts/Archivo-Narrow-ExtraBold.ttf'),
  });
  const phase = useUI(u => u.phase);
  const error = useUI(u => u.error);
  const version = useUI(u => u.version);
  const path = usePathname();
  const mode = useAppearance(a => a.mode);

  useEffect(() => { initAppearance(); boot(); }, []);
  // Web: paint the page behind the app in the theme colour too, so nothing else shows when the browser's bars move.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    for (const el of [document.documentElement, document.body]) { el.style.backgroundColor = C.bg; el.style.colorScheme = mode; }
  }, [mode]);
  useEffect(() => { if (fonts && phase !== 'booting') SplashScreen.hideAsync().catch(() => {}); }, [fonts, phase]);
  // First run: send the user through onboarding before anything else.
  useEffect(() => {
    if (phase === 'ready' && !getState().profile.onboarded && path !== '/onboarding') router.replace('/onboarding');
  }, [phase, path, version]);

  let body;
  if (!fonts || phase === 'booting' || phase === 'loading') body = <Splash />;
  else if (phase === 'signedOut') body = <AuthScreen />;
  else if (phase === 'error') body = (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
      <T size={17} w={500}>Couldn't load your data</T>
      <Muted size={13} style={{ textAlign: 'center' }}>{error}</Muted>
      <Btn variant="primary" title="Try again" onPress={() => boot()} />
    </View>
  );
  else body = <Shell><Slot /></Shell>;

  return (
    <SafeAreaProvider>
      <StatusBar style={mode === 'light' ? 'dark' : 'light'} />
      {/* keyed by theme: a switch remounts the UI so every screen picks up the new colours */}
      <View key={mode} style={{ flex: 1, backgroundColor: C.bg }}>{body}</View>
    </SafeAreaProvider>
  );
}

function Splash() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg }}>
      <View style={{ width: 28, height: 28, borderRadius: 7, backgroundColor: C.accent, boxShadow: `0 0 24px ${C.accent}` }} />
    </View>
  );
}
