const config = {
  appId: 'mg.vibemada.social',
  appName: 'Vibe Mada',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    // Set url to your deployed public HTTPS backend when generating a thin APK shell:
    // url: 'https://your-mahandry-social-domain.com',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      backgroundColor: '#05080F',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0A1628',
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
