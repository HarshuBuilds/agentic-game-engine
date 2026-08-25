/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#0f111a',
        surface: '#1a1d29',
        accent: '#8b5cf6',
        primary: '#6366f1',
        borderc: '#262b40',
        text: '#e5e7eb',
        muted: '#94a3b8',
      },
      fontFamily: {
        display: [
          'Inter',
          'system-ui',
          '-apple-system',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
      },
    },
  },
  plugins: [],
};
