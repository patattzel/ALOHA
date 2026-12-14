import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildCatalogEntry,
  mergeCatalog,
  validateCatalog,
  verifyProject
} from "../scripts/cloudron-versions.mjs";

const ROOT_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));

test("CloudronManifest.json passes community app verification", async () => {
  const result = await verifyProject({ rootDir: ROOT_DIR });
  assert.equal(result.version, "0.1.0");
  const manifest = JSON.parse(readFileSync(join(ROOT_DIR, "CloudronManifest.json"), "utf8"));
  assert.equal(manifest.minBoxVersion, "10.0.0");
  assert.equal(manifest.httpPort, 3000);
  assert.equal(manifest.httpPorts.LIVE_DOMAIN.containerPort, 3001);
  assert.ok(manifest.addons.oidc);
  assert.ok(manifest.addons.sendmail);
  assert.ok(manifest.addons.recvmail);
  assert.ok(manifest.addons.postgresql?.optional);
});

test("buildCatalogEntry and mergeCatalog generate valid digest-pinned CloudronVersions.json", async () => {
  const digest = `ghcr.io/patattzel/aloha-studio@sha256:${"a".repeat(64)}`;
  const sha = "b".repeat(40);
  const { version, entry } = await buildCatalogEntry({
    rootDir: ROOT_DIR,
    image: digest,
    revision: sha,
    repo: "patattzel/ALOHA",
    publishState: "published"
  });

  const catalog = mergeCatalog({ existingCatalog: undefined, version, entry, stable: true });
  validateCatalog(catalog);
  assert.equal(catalog.versions["0.1.0"].manifest.dockerImage, digest);
  assert.equal(catalog.versions["0.1.0"].manifest.packageUrl, `https://github.com/patattzel/ALOHA/tree/${sha}`);
  assert.ok(!catalog.versions["0.1.0"].manifest.description.startsWith("file://"));

  const dir = mkdtempSync(join(tmpdir(), "aloha-cat-"));
  try {
    const outPath = join(dir, "CloudronVersions.json");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(outPath, JSON.stringify(catalog, null, 2), "utf8");
    const verified = await verifyProject({ rootDir: ROOT_DIR, catalogPath: outPath, tag: "v0.1.0" });
    assert.equal(verified.catalogChecked, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
