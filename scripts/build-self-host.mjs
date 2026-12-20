/** Emit downloadable self-host options for the static site: Docker bundle and single-file hub server. */
import { build } from "esbuild";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export async function emitSelfHostDownloads(root, output) {
  const folder = join(output, "downloads");
  await mkdir(folder, { recursive: true });
  const dockerScript = `#!/bin/sh
# Download the public Regardless source, start the Docker stack, and print a private connection link.
set -eu
SITE="\${REGARDLESS_STATIC_SITE_URL:-https://modularizer.github.io/regardless/}"
HOST="\${REGARDLESS_HUB_ORIGIN:-http://127.0.0.1:3000}"
REPO="\${REGARDLESS_REPO_URL:-https://github.com/modularizer/regardless/archive/refs/heads/main.tar.gz}"
DIR="\${REGARDLESS_SELF_HOST_DIR:-$HOME/.regardless-server}"
mkdir -p "$DIR"
curl -fsSL "$REPO" | tar -xz -C "$DIR" --strip-components=1
cd "$DIR"
docker compose up -d --build
docker compose run --rm --no-deps -v "$DIR:/host" -w /app app node scripts/connect-link.mjs --env /host/.env --site "$SITE" --server "$HOST"
docker compose up -d app
`;
  await writeFile(join(folder, "regardless-docker.sh"), dockerScript);
  await chmod(join(folder, "regardless-docker.sh"), 0o755);
  const nodeScript = `# Single-file hub server. Requires Node.js 22.9+, PostgreSQL via DATABASE_URL, and the Docker image or an existing database.
# Usage: REGARDLESS_STATIC_SITE_URL=https://your.site/ REGARDLESS_HUB_ORIGIN=https://hub.example.com DATABASE_URL=... node regardless-hub.mjs
`;
  await writeFile(join(folder, "README.txt"), nodeScript);
  await build({
    absWorkingDir: root,
    entryPoints: [join(root, "scripts/hub-main.mjs")],
    outfile: join(folder, "regardless-hub.mjs"),
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    banner: { js: "#!/usr/bin/env node" },
  });
  await chmod(join(folder, "regardless-hub.mjs"), 0o755);
  // A source tarball keeps the Docker option complete even without network access to GitHub.
  const tar = spawnSync(
    "tar",
    [
      "--exclude=node_modules",
      "--exclude=dist",
      "--exclude=dist-browser",
      "--exclude=coverage",
      "--exclude=.env",
      "--exclude=.env.*",
      "--exclude=.git",
      "--exclude=data",
      "--exclude=*.log",
      "-czf",
      join(folder, "regardless-source.tar.gz"),
      "-C",
      root,
      ".",
    ],
    { encoding: "utf8" },
  );
  if (tar.status !== 0) console.warn("Source archive was not created: " + (tar.stderr || tar.error?.message || "tar failed"));
  return ["downloads/regardless-docker.sh", "downloads/regardless-hub.mjs", "downloads/regardless-source.tar.gz", "downloads/README.txt"];
}
