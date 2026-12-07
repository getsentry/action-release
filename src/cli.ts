import * as core from '@actions/core';
import * as tc from '@actions/tool-cache';
import { createRequire } from 'module';
import * as path from 'path';
import type createSentrySDK from 'sentry';
import type { SourcemapUploadParams } from 'sentry';
// @ts-ignore
import packageJson from '../package.json';

/**
 * The exact `sentry` version in `package.json`. The action downloads this
 * version from npm when it runs, so a bump there also bumps the CLI.
 */
const SENTRY_CLI_VERSION = packageJson.devDependencies.sentry;
const TOOL_CACHE_NAME = 'sentry-cli';

type CreateSentrySDK = typeof createSentrySDK;

/** The Sentry CLI calls the action makes. */
export interface SentryCLI {
  version: string;
  proposeVersion(): Promise<string>;
  newRelease(release: string, projects: string[]): Promise<void>;
  /** Without `commit`, Sentry finds the commits (`--auto`). */
  setCommits(release: string, commit?: string): Promise<void>;
  /** @returns the number of uploaded files, or undefined in mock mode */
  uploadSourcemaps(project: string, params: SourcemapUploadParams): Promise<number | undefined>;
  uploadDebugFiles(project: string, paths: string[]): Promise<void>;
  newDeploy(release: string, environment: string, started?: string): Promise<void>;
  finalize(release: string): Promise<void>;
}

/**
 * Loads the `sentry` npm package from the runner's tool cache, and downloads
 * it on a cache miss. The package has no dependencies and runs on the Node.js
 * of the runner that runs this action, so the runner needs neither npm nor Node.js.
 */
async function loadCreateSentrySDK(): Promise<CreateSentrySDK> {
  let dir = tc.find(TOOL_CACHE_NAME, SENTRY_CLI_VERSION);
  if (!dir) {
    const tarball = await tc.downloadTool(`https://registry.npmjs.org/sentry/-/sentry-${SENTRY_CLI_VERSION}.tgz`);
    const extracted = await tc.extractTar(tarball);
    dir = await tc.cacheDir(path.join(extracted, 'package'), TOOL_CACHE_NAME, SENTRY_CLI_VERSION);
  }
  // createRequire, so ncc does not try to bundle the downloaded package.
  return createRequire(__filename)(path.join(dir, 'dist', 'index.cjs')).default;
}

/**
 * `[<org>/]<version>` argument of the release commands. The org prefix is always
 * set, so a release with a slash in it (e.g. `feature/x`) is not read as `org/version`.
 */
const orgVersion = (release: string): string => `${process.env['SENTRY_ORG']}/${release}`;

/**
 * Loads Sentry CLI v4 and wraps the calls the action makes.
 *
 * When the `MOCK` environment variable is set, the calls that reach Sentry
 * only log their arguments.
 *
 * @param telemetryEnabled - When false, the CLI does not send its own telemetry either.
 */
export const getCLI = async (telemetryEnabled: boolean): Promise<SentryCLI> => {
  const createSDK = await loadCreateSentrySDK();
  const env = telemetryEnabled ? undefined : { ...process.env, SENTRY_CLI_NO_TELEMETRY: '1' };
  // The CLI binds the project when the SDK is created, so each project needs its own SDK.
  const sdk = (project?: string): ReturnType<CreateSentrySDK> =>
    createSDK({ token: process.env['SENTRY_AUTH_TOKEN'], project, env });

  const call = async <T>(command: string, params: unknown, run: () => Promise<T>): Promise<T | undefined> => {
    core.info(`sentry ${command} ${JSON.stringify(params)}`);
    return process.env['MOCK'] ? undefined : run();
  };

  return {
    version: createSDK.getVersion(),

    proposeVersion: async () => {
      // Reads only the environment and git, so it also runs in mock mode.
      const { version } = (await sdk().release['propose-version']()) as { version: string };
      return version;
    },

    newRelease: async (release, projects) => {
      const params = { orgVersion: orgVersion(release), project: projects };
      await call('release create', params, async () => sdk().release.create(params));
    },

    setCommits: async (release, commit) => {
      const params = { orgVersion: orgVersion(release), ...(commit ? { commit } : { auto: true }) };
      await call('release set-commits', params, async () => sdk().release['set-commits'](params));
    },

    uploadSourcemaps: async (project, params) => {
      const result = await call(`sourcemap upload (${project})`, params, async () =>
        sdk(project).sourcemap.upload(params)
      );
      return (result as { filesUploaded?: number } | undefined)?.filesUploaded;
    },

    uploadDebugFiles: async (project, paths) => {
      await call(`debug-files upload (${project})`, paths, async () =>
        sdk(project)['debug-files'].upload({}, ...paths)
      );
    },

    newDeploy: async (release, environment, started) => {
      const params = { orgVersion: orgVersion(release), environment, ...(started && { started }) };
      await call('release deploy', params, async () => sdk().release.deploy(params));
    },

    finalize: async release => {
      const params = { orgVersion: orgVersion(release) };
      await call('release finalize', params, async () => sdk().release.finalize(params));
    },
  };
};
