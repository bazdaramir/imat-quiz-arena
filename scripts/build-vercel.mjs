/**
 * Builds Vercel's Build Output (.vercel/output): the dashboard as static files and the bot as one
 * Node function. Our own TypeScript is bundled with esbuild; third-party packages (which ship fonts,
 * WASM and native binaries) are installed next to it with npm, so nothing is missed by file tracing.
 */
import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, ".vercel", "output");
const func = join(out, "functions", "api.func");
const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: "inherit" });

rmSync(out, { recursive: true, force: true });
mkdirSync(func, { recursive: true });

// 1. Database setup + webhook registration (production deployments only).
if (process.env.BOT_TOKEN && process.env.DATABASE_URL && process.env.VERCEL_ENV !== "preview") {
  run("pnpm --filter @imat/bot exec tsx scripts/vercel-setup.ts");
} else {
  console.log("skipping database/webhook setup (no credentials or preview build)");
}

// 2. Dashboard → static files.
run("pnpm --filter @imat/admin build");
cpSync(join(root, "apps", "admin", "dist"), join(out, "static", "admin"), { recursive: true });
writeFileSync(
  join(out, "static", "index.html"),
  "<!doctype html><title>IMAT Quiz Arena</title><p>IMAT Quiz Arena bot is deployed.</p>\n",
);

// 3. Function bundle.
await build({
  entryPoints: [join(root, "apps", "bot", "src", "serverless", "app.ts")],
  outfile: join(func, "index.mjs"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  logLevel: "warning",
  plugins: [
    {
      name: "external-third-party",
      setup(b) {
        // Everything that is not our own code (relative, absolute or @imat/*) stays an import.
        b.onResolve({ filter: /^[^./]/ }, (args) => {
          if (args.path.startsWith("@imat/") || /^[A-Za-z]:[\\/]/.test(args.path)) return undefined;
          return { path: args.path, external: true };
        });
      },
    },
  ],
});

// 4. Third-party dependencies, at the exact installed versions.
const dependencies = {};
for (const dir of ["apps/bot", "packages/core", "packages/content", "packages/render", "packages/shared"]) {
  const pkg = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
  const require = createRequire(join(root, dir, "package.json"));
  for (const name of Object.keys(pkg.dependencies ?? {})) {
    if (name.startsWith("@imat/") || name === "tsx") continue;
    let base = require.resolve
      .paths(name)
      .map((p) => join(p, name, "package.json"))
      .find(existsSync);
    if (!base) throw new Error(`cannot find installed ${name}`);
    dependencies[name] = JSON.parse(readFileSync(base, "utf8")).version;
  }
}
writeFileSync(
  join(func, "package.json"),
  JSON.stringify({ type: "module", private: true, dependencies }, null, 2),
);
run("npm install --omit=dev --no-audit --no-fund --no-package-lock --loglevel=error", func);

writeFileSync(
  join(func, ".vc-config.json"),
  JSON.stringify(
    {
      runtime: "nodejs22.x",
      handler: "index.mjs",
      launcherType: "Nodejs",
      shouldAddHelpers: false,
      maxDuration: 300,
      // Frankfurt: close to Telegram, Italy and an EU database.
      regions: [process.env.FUNCTION_REGION || "fra1"],
    },
    null,
    2,
  ),
);

const headers = {
  "content-security-policy":
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};
writeFileSync(
  join(out, "config.json"),
  JSON.stringify(
    {
      version: 3,
      // Hobby plan: once a day (16:30 UTC = 20:00 in Tehran).
      crons: [{ path: "/api/cron", schedule: "30 16 * * *" }],
      routes: [
        { src: "/(telegram/webhook|healthz|api/.*)", dest: "/api" },
        { src: "/admin", status: 302, headers: { location: "/admin/" } },
        { src: "/admin/(.*)", headers, continue: true },
        { handle: "filesystem" },
        { src: "/admin/.*", dest: "/admin/index.html" },
      ],
    },
    null,
    2,
  ),
);
console.log("Vercel output written to .vercel/output");
