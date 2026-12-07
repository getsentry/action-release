import * as Sentry from '@sentry/node';
import * as core from '@actions/core';
import { execFileSync } from 'child_process';
import { getCLI } from './cli';
import * as options from './options';
import * as process from 'process';
import { isTelemetryEnabled, traceStep, withTelemetry } from './telemetry';

/**
 * Sentry CLI reads commits with git. In container jobs, another user owns the
 * checkout, so git needs it marked as a safe directory.
 */
const markSafeDirectory = (directory: string): void => {
  try {
    execFileSync('git', ['config', '--global', '--add', 'safe.directory', directory]);
  } catch (error) {
    core.debug(`Could not mark the workspace a safe directory in git: ${error}`);
  }
};

const telemetryEnabled = isTelemetryEnabled();

withTelemetry(
  {
    enabled: telemetryEnabled,
  },
  async () => {
    try {
      const workspace = process.env['GITHUB_WORKSPACE'];
      if (workspace && !options.getBooleanOption('disable_safe_directory', false)) {
        markSafeDirectory(workspace);
      }

      const workingDirectory = options.getWorkingDirectory();
      const currentWorkingDirectory = process.cwd();

      if (workingDirectory) {
        process.chdir(workingDirectory);
      }

      // Validate options first so we can fail early.
      options.checkEnvironmentVariables();

      const environment = options.getEnvironment();
      const inject = options.getBooleanOption('inject', true);
      const sourcemaps = options.getSourcemaps();
      const debugFiles = options.getDebugFiles();
      const dist = options.getDist();
      const shouldFinalize = options.getBooleanOption('finalize', true);
      const deployStartedAtOption = options.getStartedAt();
      const setCommitsOption = options.getSetCommitsOption();
      const projects = options.getProjects();
      const stripPrefix = options.getStripPrefix();
      const stripCommonPrefix = options.getBooleanOption('strip_common_prefix', false);
      const cli = await getCLI(telemetryEnabled);
      core.info(`Using Sentry CLI ${cli.version}`);
      const release = await options.getRelease(cli);

      if (projects.length === 1) {
        Sentry.setTag('project', projects[0]);
      } else {
        Sentry.setTag('projects', projects.join(','));
      }

      core.debug(`Release version is ${release}`);
      await cli.newRelease(release, projects);

      Sentry.setTag('set-commits', setCommitsOption);

      if (setCommitsOption !== 'skip') {
        await traceStep('set-commits', async () => {
          core.debug(`Setting commits with option '${setCommitsOption}'`);

          if (setCommitsOption === 'auto') {
            await cli.setCommits(release);
          } else if (setCommitsOption === 'manual') {
            const { repo, commit, previousCommit } = options.getSetCommitsManualOptions();

            if (!repo || !commit) {
              throw new Error('Options `repo` and `commit` are required when `set_commits` is `manual`');
            }

            await cli.setCommits(release, `${repo}@${previousCommit ? `${previousCommit}..${commit}` : commit}`);
          }
        });
      }

      Sentry.setTag('sourcemaps', sourcemaps.length > 0);
      Sentry.setTag('inject', inject);

      if (sourcemaps.length) {
        const ext = options.getSourcemapExtensions();
        Sentry.setTag('sourcemaps-ext', ext.length ? ext.join(',') : 'default');

        await traceStep('upload-sourcemaps', async () => {
          core.debug(`Adding sourcemaps`);
          // Sentry CLI uploads one directory or glob per call, for one project.
          // The uploads run one after another, because each one can inject Debug IDs into the same files.
          for (const project of projects) {
            for (const { path, urlPrefix } of sourcemaps) {
              const filesUploaded = await cli.uploadSourcemaps(project, {
                directory: path,
                release,
                dist,
                urlPrefix,
                ext: ext.length ? ext : undefined,
                stripPrefix,
                stripCommonPrefix,
                noRewrite: !inject,
                allowEmpty: true,
              });
              if (filesUploaded === 0) {
                core.warning(`No JavaScript files with source maps found in "${path}".`);
              }
            }
          }

          Sentry.setTag('sourcemaps-uploaded', true);
        });
      }

      Sentry.setTag('debug-files', debugFiles.length > 0);

      if (debugFiles.length) {
        await traceStep('upload-debug-files', async () => {
          core.debug(`Uploading debug files`);
          // Debug files belong to a project, not a release, so upload them for each project
          for (const project of projects) {
            await cli.uploadDebugFiles(project, debugFiles);
          }
        });
      }

      if (environment) {
        await traceStep('add-environment', async () => {
          core.debug(`Adding deploy to release`);
          const started = deployStartedAtOption ? new Date(deployStartedAtOption * 1000).toISOString() : undefined;
          await cli.newDeploy(release, environment, started);
        });
      }

      Sentry.setTag('finalize', shouldFinalize);

      if (shouldFinalize) {
        await traceStep('finalizing-release', async () => {
          core.debug(`Finalizing the release`);
          await cli.finalize(release);

          Sentry.setTag('finalized', true);
        });
      }

      if (workingDirectory) {
        process.chdir(currentWorkingDirectory);
      }

      core.debug(`Done`);
      // TODO(v4): Remove `version`
      core.setOutput('version', release);
      core.setOutput('release', release);
    } catch (error) {
      core.setFailed((error as Error).message);
      throw error;
    }
  }
  // eslint-disable-next-line github/no-then -- the top level of the CommonJS bundle cannot await
).catch(() => {
  // core.setFailed has reported the error and set the exit code. Without this catch,
  // Node would also print the minified Sentry CLI source line the error came from.
});
