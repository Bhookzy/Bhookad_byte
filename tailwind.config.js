/** Storefront styles (built locally — no CDN). Run `npm run build:css` after changing markup/classes. */
module.exports = {
  content: ['./public/index.html', './public/js/**/*.js'],
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'], display: ['Plus Jakarta Sans', 'Inter', 'system-ui', 'sans-serif'] },
      colors: {
        bhookzy: {
          crimson: '#D94A58',
          orange: '#086B3A',
          gold: '#FFD84D',
          charcoal: '#171A1C',
          muted: '#6B7280',
          ivory: '#F7FAF7',
          border: '#E3ECE5',
          veg: '#086B3A',
          vegDark: '#064B2C',
          vegBg: '#ECF7F0',
        },
      },
      boxShadow: {
        '2xs': '0 1px 2px rgba(23, 26, 28, 0.05)',
        'lux-card': '0 6px 22px -6px rgba(6, 75, 44, 0.08), 0 2px 6px rgba(23, 26, 28, 0.04)',
        'lux-hover': '0 14px 30px -8px rgba(8, 107, 58, 0.16), 0 4px 12px -2px rgba(23, 26, 28, 0.06)',
        'google-search': '0 3px 14px -2px rgba(23, 26, 28, 0.08)',
      },
      scale: { 98: '.98' },
    },
  },
  safelist: ['hidden', 'opacity-60', 'translate-x-0', 'translate-x-full'],
  plugins: [],
};
