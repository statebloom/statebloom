export default defineNuxtConfig({
  app: { head: { htmlAttrs: { lang: 'en' }, link: [{ href: 'data:,', rel: 'icon' }] } },
  compatibilityDate: '2026-12-01',
  css: ['@statebloom/ui/styles.css'],
  devtools: { enabled: false },
  telemetry: false,
  vue: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('sb-') } },
});
