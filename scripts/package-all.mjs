import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const packagesDir = path.join(rootDir, "packages");
const desktopDir = "C:\\Users\\35238\\Desktop";

fs.mkdirSync(packagesDir, { recursive: true });

const bundles = [
  {
    zipName: "liquid-glass-swarm-extension.zip",
    srcDir: path.join(rootDir, "swarm-rebuild"),
    rootFolder: "swarm-rebuild",
  },
  {
    zipName: "liquid-glass-page-boot-skill.zip",
    srcDir: path.join(rootDir, "skills", "liquid-glass-page-boot"),
    rootFolder: "liquid-glass-page-boot",
  },
  {
    zipName: "dual-audio-channel-control-skill.zip",
    srcDir: path.join(rootDir, "skills", "dual-audio-channel-control"),
    rootFolder: "dual-audio-channel-control",
  },
  {
    zipName: "dsh-liquid-glass-cursors-plugin.zip",
    srcDir: path.join(rootDir, "deepseek-harness-plugin"),
    rootFolder: "dsh-liquid-glass-cursors",
  },
];

const pyZip = `
import os, sys, zipfile
src, out_zip, root_name = sys.argv[1], sys.argv[2], sys.argv[3]
skip = {'.DS_Store', 'node_modules', '__pycache__', '.git'}
with zipfile.ZipFile(out_zip, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for cur, dirs, files in os.walk(src):
        dirs[:] = sorted(d for d in dirs if d not in skip)
        for fn in sorted(files):
            if fn in skip:
                continue
            fp = os.path.join(cur, fn)
            rel = os.path.relpath(fp, src).replace('\\\\', '/')
            zf.write(fp, f"{root_name}/{rel}")
print(out_zip, os.path.getsize(out_zip))
`;

for (const b of bundles) {
  if (!fs.existsSync(b.srcDir)) {
    throw new Error(`Missing source dir: ${b.srcDir}`);
  }
  const pkgOut = path.join(packagesDir, b.zipName);
  const deskOut = path.join(desktopDir, b.zipName);
  execFileSync("python", ["-c", pyZip, b.srcDir, pkgOut, b.rootFolder], { stdio: "inherit" });
  fs.copyFileSync(pkgOut, deskOut);
  console.log(`Synced -> ${deskOut}`);
}
