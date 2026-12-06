import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'static',
  site: 'https://kt-tweaks-apbx.vercel.app',
  security: {
    csp: {
      directives: [
        "default-src 'none'",
        "base-uri 'none'",
        "object-src 'none'",
        "form-action 'none'",
        "img-src 'self'",
        "connect-src 'none'",
        "font-src 'none'",
      ],
      scriptDirective: {
        resources: ["'self'", { resource: "'none'", kind: 'attribute' }],
      },
      styleDirective: {
        resources: ["'self'", { resource: "'none'", kind: 'attribute' }],
      },
    },
  },
});
