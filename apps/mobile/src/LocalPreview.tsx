import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, AppState, Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { WebView } from 'react-native-webview'
import { previewNavigation, type PreviewTicket } from './policy'
import { en as t } from './copy'

// A new iOS WKWebView for each grant. Never copy the Studio bridge, request
// headers, network credentials or website data store into this component.
export function LocalPreview({ ticket, close }: { ticket: PreviewTicket; close: () => void }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const source = useMemo(() => ({ uri: ticket.url }), [ticket])
  useEffect(() => {
    const remaining = ticket.expires - Date.now()
    if (remaining <= 0 || AppState.currentState !== 'active') return close()
    const timer = setTimeout(close, remaining)
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') close()
    })
    return () => {
      clearTimeout(timer)
      subscription.remove()
    }
  }, [ticket, close])
  useEffect(() => {
    if (status !== 'loading') return
    const timer = setTimeout(() => setStatus('failed'), 20000)
    return () => clearTimeout(timer)
  }, [status])
  const failed = () => setStatus('failed')
  return (
    <Modal visible presentationStyle="fullScreen" onRequestClose={close}>
      <SafeAreaProvider>
        <SafeAreaView style={styles.page} onAccessibilityEscape={close}>
          <View style={styles.bar}>
            <Text style={styles.title} accessibilityRole="header">
              {t.preview}
            </Text>
            <Pressable onPress={close} style={styles.close} accessibilityRole="button">
              <Text style={styles.label}>{t.closePreview}</Text>
            </Pressable>
          </View>
          {status === 'loading' && (
            <ActivityIndicator color="#bda6ff" accessibilityLabel={t.openingPreview} />
          )}
          {status === 'failed' ? (
            <Text accessibilityRole="alert" style={styles.failure}>
              {t.previewError}
            </Text>
          ) : (
            <WebView
              source={source}
              style={styles.page}
              incognito
              cacheEnabled={false}
              sharedCookiesEnabled={false}
              thirdPartyCookiesEnabled={false}
              useSharedProcessPool={false}
              // Intercept every scheme before the library can use Linking.
              originWhitelist={['*']}
              onShouldStartLoadWithRequest={(request) =>
                previewNavigation(ticket, request.url, request.isTopFrame, Date.now())
              }
              onNavigationStateChange={(event) => {
                if (!previewNavigation(ticket, event.url, true, Date.now())) failed()
              }}
              onOpenWindow={failed}
              onFileDownload={failed}
              onLoad={(event) => {
                if (!previewNavigation(ticket, event.nativeEvent.url, true, Date.now()))
                  return failed()
                setStatus((previous) => (previous === 'loading' ? 'ready' : previous))
              }}
              onError={failed}
              onHttpError={failed}
              onContentProcessDidTerminate={failed}
              renderError={() => <View />}
              webviewDebuggingEnabled={false}
              allowFileAccess={false}
              allowFileAccessFromFileURLs={false}
              allowUniversalAccessFromFileURLs={false}
              allowsLinkPreview={false}
              allowsBackForwardNavigationGestures={false}
              dataDetectorTypes="none"
              javaScriptCanOpenWindowsAutomatically={false}
              mixedContentMode="never"
              geolocationEnabled={false}
              mediaCapturePermissionGrantType="deny"
              mediaPlaybackRequiresUserAction
              allowsAirPlayForMediaPlayback={false}
              allowsPictureInPictureMediaPlayback={false}
              contentInsetAdjustmentBehavior="never"
            />
          )}
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  )
}
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#101015' },
  bar: {
    paddingHorizontal: 16,
    backgroundColor: '#17171e',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: { fontSize: 17, fontWeight: '600', color: '#f2f1fa', flexShrink: 1 },
  close: { minWidth: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  label: { fontSize: 16, color: '#bda6ff', fontWeight: '600' },
  failure: { color: '#f2f1fa', fontSize: 16, padding: 24 },
})
