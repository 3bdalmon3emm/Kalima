import { PrismaClient } from "../../apps/store-api/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const globalForPrisma = global as unknown as {
  prisma: PrismaClient | undefined;
  pool: Pool | undefined;
};

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is not set");
}

// Extract the schema from the DATABASE_URL (?schema=kalima), default to "public"
const schema = new URL(databaseUrl).searchParams.get("schema") ?? "public";

// Connections this process may hold at once (DB_POOL_MAX, default 5). The
// database is shared with another platform: raise it only within the
// server's max_connections.
const poolMax = Math.max(1, Number(process.env.DB_POOL_MAX) || 5);

const pool =
  globalForPrisma.pool ??
  new Pool({
    connectionString: databaseUrl,
    max: poolMax,
    idleTimeoutMillis: 30000,
  });
const adapter = new PrismaPg(pool, { schema });

export const prisma = globalForPrisma.prisma ?? new PrismaClient({ adapter });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
  globalForPrisma.pool = pool;
}

export type { PrismaClient };
