import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  AppState,
  Image,
  Alert,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  ScrollView,
} from 'react-native'
import { StatusBar } from 'expo-status-bar'
import * as Haptics from 'expo-haptics'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { WebView } from 'react-native-webview'
import {
  allowed,
  parseFeedback,
  parsePreview,
  previewCapability,
  studioOrigin,
  type Feedback,
  type PreviewTicket,
} from './policy'
import { LocalPreview } from './LocalPreview'
import { en as t } from './copy'
import icon from '../assets/icon.png'

const origin = studioOrigin(process.env.EXPO_PUBLIC_STUDIO_ORIGIN, __DEV__)
const colors = {
  bg: '#101015',
  panel: '#17171e',
  primary: '#7343d6',
  tint: '#302648',
  accent: '#bda6ff',
  text: '#f2f1fa',
  muted: '#a4a4b6',
}
type Frame = 'loading' | 'ready' | 'offline' | 'stopped' | 'unconfigured'

function Screen({ frame, retry }: { frame: Exclude<Frame, 'ready'>; retry: () => void }) {
  const copy = {
    loading: [t.tagline, t.opening],
    offline: [t.unreachable, t.offline],
    stopped: [t.stopped, t.reload],
    unconfigured: [t.missing, t.setup],
  }[frame]
  return (
    <ScrollView
      style={styles.overlay}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.card} accessibilityLiveRegion="polite">
        <Image accessible={false} style={styles.logo} source={icon} />
        <Text style={styles.brand}>{t.name}</Text>
        <Text style={styles.heading} accessibilityRole="header">
          {copy[0]}
        </Text>
        {frame === 'loading' && <ActivityIndicator color={colors.accent} size="small" />}
        <Text style={styles.note}>{copy[1]}</Text>
        {(frame === 'offline' || frame === 'stopped') && (
          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
            onPress={retry}
          >
            <Text style={styles.buttonLabel}>{t.retry}</Text>
          </Pressable>
        )}
      </View>
    </ScrollView>
  )
}

async function vibrate(kind: Feedback) {
  if (kind === 'selection') await Haptics.selectionAsync()
  else
    await Haptics.notificationAsync(
      kind === 'success'
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Error,
    )
}

function Studio({ origin }: { origin: string }) {
  const capability = previewCapability(
    Platform.OS,
    __DEV__,
    process.env.EXPO_PUBLIC_ENABLE_LOCAL_PREVIEW,
    origin,
  )
  const [preview, setPreview] = useState<PreviewTicket | null>(null)
  const previousExpiry = useRef(0)
  // A delayed dismissal callback must not close the next viewer.
  const closePreview = useCallback(() => {
    setPreview((current) => (current === preview ? null : current))
  }, [preview])
  const ref = useRef<WebView<object>>(null)
  const canGoBack = useRef(false)
  const lastHaptic = useRef(0)
  const [frame, setFrame] = useState<Frame>('loading')
  const [blocked, setBlocked] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (frame !== 'ready' || blocked || !capability) closePreview()
  }, [frame, blocked, capability, closePreview])
  const retry = useCallback(() => {
    setBlocked(false)
    canGoBack.current = false
    setFrame('loading')
    setAttempt((n) => n + 1)
  }, [])
  useEffect(() => {
    if (frame !== 'loading') return
    const timeout = setTimeout(() => setFrame('offline'), 25000)
    return () => clearTimeout(timeout)
  }, [frame, attempt])
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const event = BackHandler.addEventListener('hardwareBackPress', () => {
      if (blocked) {
        setBlocked(false)
        return true
      }
      if (frame !== 'ready') return false
      if (canGoBack.current) {
        ref.current?.goBack()
      } else {
        Alert.alert(t.leave, t.warning, [
          { text: t.cancel, style: 'cancel' },
          { text: t.exit, style: 'destructive', onPress: () => BackHandler.exitApp() },
        ])
      }
      return true
    })
    return () => event.remove()
  }, [blocked, frame])

  return (
    <KeyboardAvoidingView
      style={styles.page}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {blocked && (
        <View style={styles.alert} accessibilityLiveRegion="polite">
          <Text style={styles.alertTitle}>{t.blocked}</Text>
          <Text style={styles.note}>{t.internal}</Text>
          <Pressable
            accessibilityRole="button"
            style={styles.dismiss}
            onPress={() => setBlocked(false)}
          >
            <Text style={styles.dismissLabel}>{t.dismiss}</Text>
          </Pressable>
        </View>
      )}
      {(frame === 'loading' || frame === 'ready') && (
        <WebView<object>
          key={attempt}
          ref={ref}
          source={{ uri: origin + '/' }}
          applicationNameForUserAgent={capability}
          style={styles.page}
          containerStyle={styles.page}
          // WebView otherwise hands unlisted schemes to the OS before our callback.
          originWhitelist={['*']}
          onShouldStartLoadWithRequest={(request) => {
            if (capability && request.isTopFrame !== true) return false
            if (allowed(origin, request.url)) return true
            if (request.isTopFrame !== false) setBlocked(true)
            return false
          }}
          onOpenWindow={() => setBlocked(true)}
          onNavigationStateChange={(state) => {
            if (!allowed(origin, state.url)) {
              ref.current?.stopLoading()
              setBlocked(true)
              setFrame('stopped')
              return
            }
            canGoBack.current = state.canGoBack
          }}
          onLoad={(event) => {
            if (allowed(origin, event.nativeEvent.url))
              setFrame((current) => (current === 'loading' ? 'ready' : current))
          }}
          onError={() => setFrame('offline')}
          onHttpError={(event) => {
            if (event.nativeEvent.url === origin + '/') setFrame('offline')
          }}
          onContentProcessDidTerminate={() => setFrame('stopped')}
          onRenderProcessGone={() => setFrame('stopped')}
          onMessage={(event) => {
            const now = Date.now()
            if (frame !== 'ready' || blocked || preview) return
            if (capability && AppState.currentState === 'active') {
              const grant = parsePreview(
                capability,
                event.nativeEvent.url,
                event.nativeEvent.data,
                now,
                previousExpiry.current,
              )
              if (grant) {
                previousExpiry.current = grant.expires
                setPreview((current) => current ?? grant)
                return
              }
            }
            if (now - lastHaptic.current < 250) return
            const kind = parseFeedback(origin, event.nativeEvent.url, event.nativeEvent.data)
            if (!kind) return
            lastHaptic.current = now
            void vibrate(kind).catch(() => undefined)
          }}
          webviewDebuggingEnabled={false}
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          javaScriptCanOpenWindowsAutomatically={false}
          setSupportMultipleWindows
          domStorageEnabled
          javaScriptEnabled
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          mixedContentMode="never"
          geolocationEnabled={false}
          allowsLinkPreview={false}
          mediaCapturePermissionGrantType="deny"
          mediaPlaybackRequiresUserAction
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          allowsBackForwardNavigationGestures={false}
          keyboardDisplayRequiresUserAction
          hideKeyboardAccessoryView={false}
          renderError={() => <View />}
        />
      )}
      {frame !== 'ready' && <Screen frame={frame} retry={retry} />}
      {capability && frame === 'ready' && !blocked && preview && (
        <LocalPreview key={preview.expires} ticket={preview} close={closePreview} />
      )}
    </KeyboardAvoidingView>
  )
}

export function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={styles.page}>
        {origin ? (
          <Studio origin={origin} />
        ) : (
          <Screen frame="unconfigured" retry={() => undefined} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: colors.bg },
  content: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: { maxWidth: 380, width: '100%', alignItems: 'center', gap: 12 },
  logo: {
    height: 66,
    width: 66,
    borderRadius: 18,
    backgroundColor: colors.tint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brand: { color: colors.text, fontSize: 32, fontWeight: '700', letterSpacing: -1.5 },
  heading: {
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.6,
    color: colors.text,
    marginBottom: 6,
  },
  note: { fontSize: 15, lineHeight: 22, color: colors.muted, textAlign: 'center' },
  button: {
    minHeight: 50,
    paddingHorizontal: 26,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 10,
    backgroundColor: colors.primary,
    marginTop: 16,
  },
  buttonLabel: { color: 'white', fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.8 },
  alert: { paddingTop: 14, paddingHorizontal: 18, backgroundColor: colors.panel, gap: 4 },
  alertTitle: { color: colors.text, textAlign: 'center', fontSize: 16, fontWeight: '600' },
  dismiss: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  dismissLabel: { color: colors.accent, fontSize: 16, fontWeight: '600' },
})
