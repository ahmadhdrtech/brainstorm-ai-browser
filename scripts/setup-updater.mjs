// Siapkan pembaruan otomatis (sekali saja, oleh pemilik repo):
//   npm run setup:updater
// 1. Membuat pasangan kunci tanda tangan update (Tauri signer) di ~/.tauri/brainstorm-ai.key
//    (CLI akan meminta password: catat baik-baik).
// 2. Menulis kunci PUBLIK ke src-tauri/tauri.conf.json (plugins.updater.pubkey).
// 3. Menampilkan langkah menyimpan kunci PRIVAT sebagai GitHub Secret.
// Kunci privat TIDAK PERNAH boleh di-commit. Kalau hilang, pengguna lama tidak bisa
// menerima update otomatis lagi (harus pasang ulang manual).
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const dir = join(homedir(), ".tauri");
const key = join(dir, "brainstorm-ai.key");
const conf = new URL("../src-tauri/tauri.conf.json", import.meta.url);

if (!existsSync(key)) {
  mkdirSync(dir, { recursive: true });
  console.log(`Membuat kunci di ${key} …`);
  execSync(`npx tauri signer generate -w "${key}"`, { stdio: "inherit" });
} else {
  console.log(`Kunci sudah ada: ${key} (dipakai ulang)`);
}

const pub = readFileSync(`${key}.pub`, "utf8").trim();
const c = JSON.parse(readFileSync(conf, "utf8"));
c.plugins ??= {};
c.plugins.updater ??= {};
c.plugins.updater.pubkey = pub;
writeFileSync(conf, `${JSON.stringify(c, null, 2)}\n`);
console.log("\nKunci publik ditulis ke src-tauri/tauri.conf.json. Commit dan push file itu.\n");
console.log("Langkah berikutnya (sekali saja) di GitHub → Settings → Secrets and variables → Actions → New repository secret:");
console.log(`  TAURI_SIGNING_PRIVATE_KEY            = isi file ${key}`);
console.log("  TAURI_SIGNING_PRIVATE_KEY_PASSWORD   = password yang tadi kamu ketik");
console.log("\nAtau dengan GitHub CLI:");
console.log(`  gh secret set TAURI_SIGNING_PRIVATE_KEY < "${key}"`);
console.log("  gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD");
console.log("\nSimpan juga salinan file kunci itu di tempat aman (misalnya password manager).");
