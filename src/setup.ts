import * as fs from "node:fs";
import * as core from "@actions/core";
import type { Inputs } from "./config.js";
import { ComposeCommand } from "./dockerCompose.js";
import { EnvFile, generateSecret } from "./env.js";

const COMPOSE_URL = "https://goauthentik.io/compose.yml";
const VERSION_INDEX_URL = "https://version.goauthentik.io/versions/authentik/index.json";
// Position in the index's families list, newest family first.
const VERSION_KEYWORDS: Record<string, number> = { stable: 0, oldstable: 1 };

export interface PrepareResult {
  adminToken: string;
  adminPassword: string;
}

export function prepare(inputs: Inputs, envFile: EnvFile): PrepareResult {
  const pgPass = generateSecret(32);
  const secretKey = generateSecret(40);

  envFile.set("PG_PASS", pgPass);
  envFile.set("AUTHENTIK_SECRET_KEY", secretKey);
  envFile.set("AUTHENTIK_ERROR_REPORTING__ENABLED", "true");
  envFile.set("AUTHENTIK_ERROR_REPORTING__ENVIRONMENT", inputs.sentryEnv);
  envFile.set("AUTHENTIK_DISABLE_UPDATE_CHECK", "true");
  envFile.set("AUTHENTIK_DISABLE_STARTUP_ANALYTICS", "true");
  envFile.set("AUTHENTIK_WEB__BASE_URL", "http://localhost:9000");
  envFile.set("CI", "true");

  const adminToken = generateSecret(32);
  envFile.set("AUTHENTIK_BOOTSTRAP_TOKEN", adminToken);

  const adminPassword = generateSecret(32);
  envFile.set("AUTHENTIK_BOOTSTRAP_PASSWORD", adminPassword);

  return { adminToken, adminPassword };
}

export async function configure(
  inputs: Inputs,
  envFile: EnvFile,
  composeFilePath: string,
): Promise<ComposeCommand> {
  if (core.isDebug()) {
    envFile.set("AUTHENTIK_LOG_LEVEL", "debug");
  }

  if (inputs.version === "beta") {
    envFile.set("AUTHENTIK_IMAGE", "ghcr.io/goauthentik/dev-server");
    envFile.set("AUTHENTIK_TAG", "gh-next");
    envFile.set(
      "AUTHENTIK_OUTPOSTS__DOCKER_IMAGE_BASE",
      "ghcr.io/goauthentik/dev-%(type)s:gh-%(build_hash)s",
    );
  } else if (inputs.version.indexOf(":") !== -1) {
    const { image, tag } = splitImageReference(inputs.version);
    envFile.set("AUTHENTIK_IMAGE", image);
    envFile.set("AUTHENTIK_TAG", tag);
    const imageBase = image.replaceAll("server", "");
    envFile.set("AUTHENTIK_OUTPOSTS__DOCKER_IMAGE_BASE", `${imageBase}-%(type)s:gh-%(build_hash)s`);
  } else if (Object.hasOwn(VERSION_KEYWORDS, inputs.version)) {
    envFile.set("AUTHENTIK_TAG", await resolveVersion(VERSION_KEYWORDS[inputs.version]));
  } else {
    envFile.set("AUTHENTIK_TAG", inputs.version);
  }

  for (const line of inputs.env) {
    const { key, value } = parseEnvLine(line);
    envFile.set(key, value);
  }

  const resp = await fetch(COMPOSE_URL);
  if (!resp.ok) {
    throw new Error(`Failed to download docker-compose.yml from ${COMPOSE_URL}: ${resp.status}`);
  }
  fs.writeFileSync(composeFilePath, await resp.text());

  return new ComposeCommand(envFile.path, [composeFilePath]);
}

/**
 * Latest patch of the family at `index` in the version index (0 = stable, 1 = oldstable).
 */
export async function resolveVersion(index: number): Promise<string> {
  const resp = await fetch(VERSION_INDEX_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch version index from ${VERSION_INDEX_URL}: ${resp.status}`);
  }
  const { families } = (await resp.json()) as { families: { version: string }[] };
  const version = families[index]?.version;
  if (!version) {
    throw new Error(`Version index has no family at position ${index}`);
  }
  core.info(`Resolved authentik version ${version}`);
  return version;
}

/**
 * Split `image:tag` on the last colon, so a registry port stays part of the image.
 */
export function splitImageReference(reference: string): { image: string; tag: string } {
  const index = reference.lastIndexOf(":");

  return { image: reference.slice(0, index), tag: reference.slice(index + 1) };
}

export function parseEnvLine(line: string): { key: string; value: string } {
  const index = line.indexOf("=");
  // The value may be a secret, so the message never includes it.
  if (index === -1) {
    throw new Error("env: every line must be KEY=VALUE");
  }
  const key = line.slice(0, index);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
    throw new Error(`env: "${key}" is not a valid variable name`);
  }
  return { key, value: line.slice(index + 1) };
}
