import fs from "fs";
import path from "path";
import crypto from "crypto";
import dotenv from "dotenv";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import { migrate as migrateNeon } from "drizzle-orm/neon-http/migrator";
import { closeLocalDb, ensureDbReady, isUsingNeon } from "./index";
import * as schema from "./schema";
import { runSeed } from "./seed";

function ensureEnvLocal(): { created: boolean; envPath: string } {
  const cwd = process.cwd();
  const envLocalPath = path.join(cwd, ".env.local");
  const envExamplePath = path.join(cwd, ".env.example");

  if (fs.existsSync(envLocalPath)) {
    return { created: false, envPath: envLocalPath };
  }

  let content = fs.existsSync(envExamplePath)
    ? fs.readFileSync(envExamplePath, "utf8")
    : "";

  const generatedSecret = crypto.randomBytes(32).toString("hex");

  const setOrReplaceEnvVar = (src: string, key: string, value: string) => {
    const lineRegex = new RegExp(`^${key}=.*$`, "m");
    const formatted = `${key}="${value}"`;
    if (lineRegex.test(src)) {
      return src.replace(lineRegex, formatted);
    }
    return src.trimEnd() + `\n${formatted}\n`;
  };

  // Ensure DATABASE_URL placeholder from older .env.example isn't kept active
  content = setOrReplaceEnvVar(content, "DATABASE_URL", "");
  content = setOrReplaceEnvVar(content, "AUTH_SECRET", generatedSecret);
  content = setOrReplaceEnvVar(content, "AUTH_URL", "http://localhost:3000");
  content = setOrReplaceEnvVar(content, "ADMIN_EMAIL", "admin@aeha.local");
  content = setOrReplaceEnvVar(content, "ADMIN_PASSWORD", "Admin@12345");
  content = setOrReplaceEnvVar(content, "ANALYST_EMAIL", "analyst@aeha.local");
  content = setOrReplaceEnvVar(content, "ANALYST_PASSWORD", "Analyst@12345");
  content = setOrReplaceEnvVar(content, "DEFAULT_MODE", "demo");

  fs.writeFileSync(envLocalPath, content, "utf8");
  return { created: true, envPath: envLocalPath };
}

async function runSetup() {
  console.log("AEHA Local & Demo Setup");
  console.log("=======================");

  const { created, envPath } = ensureEnvLocal();
  dotenv.config({ path: envPath, override: true });
  console.log(
    created
      ? `Created .env.local with safe defaults (${envPath})`
      : `Using existing .env.local (${envPath})`
  );

  const migrationsFolder = path.join(process.cwd(), "src", "lib", "db", "migrations");

  if (isUsingNeon()) {
    console.log("DATABASE_URL detected -> applying migrations to Neon PostgreSQL...");
    const sql = neon(process.env.DATABASE_URL!.trim());
    const neonDb = drizzleNeon(sql, { schema });
    await migrateNeon(neonDb, { migrationsFolder });
  } else {
    console.log("DATABASE_URL not set -> initializing embedded local PostgreSQL (PGlite)...");
    await ensureDbReady();
  }

  console.log("Seeding realistic examiner demo dataset (idempotent)...");
  const seedResult = await runSeed({ reset: false });
  if (seedResult.seeded) {
    console.log("Demo data seeded:", JSON.stringify(seedResult.counts));
  } else {
    console.log("Demo data already populated; existing records preserved.");
  }

  await closeLocalDb();

  const adminEmail = process.env.ADMIN_EMAIL || "admin@aeha.local";
  const adminPassword = process.env.ADMIN_PASSWORD || "Admin@12345";
  const analystEmail = process.env.ANALYST_EMAIL || "analyst@aeha.local";
  const analystPassword = process.env.ANALYST_PASSWORD || "Analyst@12345";

  console.log("");
  console.log("Setup complete! Start the app with: npm run dev");
  console.log("--------------------------------------------------");
  console.log("Login URL:        http://localhost:3000/login");
  console.log(`Admin Email:      ${adminEmail}`);
  console.log(`Admin Password:   ${adminPassword}`);
  console.log(`Analyst Email:    ${analystEmail}`);
  console.log(`Analyst Password: ${analystPassword}`);
  console.log("--------------------------------------------------");
}

runSetup()
  .then(() => process.exit(0))
  .catch(async (err) => {
    console.error("Setup failed:", err);
    await closeLocalDb();
    process.exit(1);
  });
