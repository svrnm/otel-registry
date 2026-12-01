import { defineConfig } from 'astro/config';

// BASE_PATH is for hosting under a sub-path, such as GitHub Pages: BASE_PATH=/otel-registry/
export default defineConfig({ base: process.env.BASE_PATH || '/' });
