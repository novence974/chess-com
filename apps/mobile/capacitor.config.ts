import type { CapacitorConfig } from '@capacitor/cli';

// شطرنج العرب — Capacitor يلفّ بناء الموقع نفسه (apps/web/dist) دون نسخ كوده.
// الحسابات والبيانات: مشروع Supabase نفسه الخاص بالموقع، ويصل التطبيقَين
// (أندرويد وآيفون) عبر متغيرَي البناء العامَّين VITE_SUPABASE_URL و
// VITE_SUPABASE_ANON_KEY (anon key عام فقط؛ لا service_role ولا أي سر هنا).
const config: CapacitorConfig = {
  appId: 'com.novence974.arabchess',
  appName: 'شطرنج العرب',
  webDir: '../web/dist',
  backgroundColor: '#302e2b',
  android: {
    // https://localhost داخل التطبيق: لازم لعمل Service Worker وfetch الآمن.
    allowMixedContent: false,
  },
  ios: {
    contentInset: 'automatic',
    backgroundColor: '#302e2b',
  },
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
    hostname: 'localhost',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      backgroundColor: '#302e2b',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#302e2b',
    },
  },
};

export default config;
