import type { AppLanguage } from '../types/sonic';

interface TranslationBundle {
  nav: {
    dashboard: string;
    squad: string;
    microphone: string;
    earphones: string;
    overlay: string;
    performance: string;
    settings: string;
  };
  common: {
    enabled: string;
    disabled: string;
    masterPower: string;
    overlayToggle: string;
    micTestStart: string;
    micTestStop: string;
    reset: string;
    download: string;
    supported: string;
    unsupported: string;
    unavailable: string;
  };
  headings: {
    dashboard: string;
    squad: string;
    microphone: string;
    earphones: string;
    overlay: string;
    performance: string;
    settings: string;
  };
}

export const TRANSLATIONS: Record<AppLanguage, TranslationBundle> = {
  en: {
    nav: {
      dashboard: 'Dashboard',
      squad: 'Squad',
      microphone: 'Microphone',
      earphones: 'Earphones',
      overlay: 'Overlay',
      performance: 'Performance',
      settings: 'Settings',
    },
    common: {
      enabled: 'Active',
      disabled: 'Off',
      masterPower: 'Master Audio',
      overlayToggle: 'Floating Overlay',
      micTestStart: 'Start Mic Test',
      micTestStop: 'Stop Mic Test',
      reset: 'Reset',
      download: 'Download',
      supported: 'Supported',
      unsupported: 'Unsupported',
      unavailable: 'Unavailable',
    },
    headings: {
      dashboard: 'Control Dashboard',
      squad: 'Squad Voice Rooms',
      microphone: 'Microphone Studio',
      earphones: 'Earphone Studio',
      overlay: 'Floating Gaming Overlay',
      performance: 'Performance Monitor',
      settings: 'Settings & Android Source',
    },
  },
  hi: {
    nav: {
      dashboard: 'डैशबोर्ड',
      squad: 'स्क्वाड',
      microphone: 'माइक्रोफोन',
      earphones: 'इयरफ़ोन',
      overlay: 'ओवरले',
      performance: 'परफॉर्मेंस',
      settings: 'सेटिंग्स',
    },
    common: {
      enabled: 'चालू',
      disabled: 'बंद',
      masterPower: 'मास्टर ऑडियो',
      overlayToggle: 'फ़्लोटिंग ओवरले',
      micTestStart: 'माइक टेस्ट शुरू करें',
      micTestStop: 'माइक टेस्ट रोकें',
      reset: 'रीसेट',
      download: 'डाउनलोड',
      supported: 'समर्थित',
      unsupported: 'असमर्थित',
      unavailable: 'उपलब्ध नहीं',
    },
    headings: {
      dashboard: 'कंट्रोल डैशबोर्ड',
      squad: 'स्क्वाड वॉइस रूम',
      microphone: 'माइक्रोफोन स्टूडियो',
      earphones: 'इयरफ़ोन स्टूडियो',
      overlay: 'फ़्लोटिंग गेमिंग ओवरले',
      performance: 'परफॉर्मेंस मॉनिटर',
      settings: 'सेटिंग्स और एंड्रॉइड सोर्स',
    },
  },
  ne: {
    nav: {
      dashboard: 'ड्यासबोर्ड',
      squad: 'स्क्वाड',
      microphone: 'माइक्रोफोन',
      earphones: 'इयरफोन',
      overlay: 'ओभरले',
      performance: 'परफर्मेन्स',
      settings: 'सेटिङ्स',
    },
    common: {
      enabled: 'सक्रिय',
      disabled: 'बन्द',
      masterPower: 'मास्टर अडियो',
      overlayToggle: 'फ्लोटिङ ओभरले',
      micTestStart: 'माइक टेस्ट सुरु',
      micTestStop: 'माइक टेस्ट रोक्नुहोस्',
      reset: 'रिसेट',
      download: 'डाउनलोड',
      supported: 'समर्थित',
      unsupported: 'असमर्थित',
      unavailable: 'उपलब्ध छैन',
    },
    headings: {
      dashboard: 'कन्ट्रोल ड्यासबोर्ड',
      squad: 'स्क्वाड भ्वाइस रुम',
      microphone: 'माइक्रोफोन स्टुडियो',
      earphones: 'इयरफोन स्टुडियो',
      overlay: 'फ्लोटिङ गेमिङ ओभरले',
      performance: 'परफर्मेन्स मोनिटर',
      settings: 'सेटिङ्स र एन्ड्रोइड सोर्स',
    },
  },
  es: {
    nav: {
      dashboard: 'Panel',
      squad: 'Escuadrón',
      microphone: 'Micrófono',
      earphones: 'Auriculares',
      overlay: 'Superposición',
      performance: 'Rendimiento',
      settings: 'Ajustes',
    },
    common: {
      enabled: 'Activo',
      disabled: 'Apagado',
      masterPower: 'Audio Maestro',
      overlayToggle: 'Overlay Flotante',
      micTestStart: 'Probar Micrófono',
      micTestStop: 'Detener Prueba',
      reset: 'Restablecer',
      download: 'Descargar',
      supported: 'Compatible',
      unsupported: 'No compatible',
      unavailable: 'No disponible',
    },
    headings: {
      dashboard: 'Panel de Control',
      squad: 'Salas de Voz de Escuadrón',
      microphone: 'Estudio de Micrófono',
      earphones: 'Estudio de Auriculares',
      overlay: 'Overlay Gaming Flotante',
      performance: 'Monitor de Rendimiento',
      settings: 'Ajustes y Código Android',
    },
  },
};

export const LANGUAGE_LABELS: Record<AppLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी (Hindi)',
  ne: 'नेपाली (Nepali)',
  es: 'Español',
};
