import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.poultrypro.app',
  appName: 'PoultryPro',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
