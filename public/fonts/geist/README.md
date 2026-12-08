# Geist and Geist Mono (self-hosted)

- Source: npm package `geist` 1.9.2 (https://github.com/vercel/geist-font), files
  `dist/fonts/geist-sans/Geist-Variable.woff2` and `dist/fonts/geist-mono/GeistMono-Variable.woff2`.
- Licence: SIL Open Font License 1.1, full text in `OFL.txt` (Copyright (c) 2023 Vercel,
  in collaboration with basement.studio).
- Loaded with `next/font/local` in `src/app/layout.tsx`: served from this origin only,
  no request to an external host (the CSP `font-src 'self'` forbids it).
