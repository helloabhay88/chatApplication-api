export const ALLOWED_ORIGINS = process.env.CLIENT_URLS
  ? process.env.CLIENT_URLS.split(',').map((origin) => origin.trim()).filter(Boolean)
  : ['https://socketmate.vercel.app', 'http://localhost:5173'];
