import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Not needed by `prisma generate`, so it may be missing at build time.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
