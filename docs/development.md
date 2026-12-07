# Pre-requirements

This setup assumes you have [Yarn][Yarn], [Volta][volta] and [pre-commit][pre-commit] installed.

After cloning the repo, run

```bash
# Install or update application dependencies
make
```

# Development of `getsentry/action-release`

This document aims to provide guidelines for maintainers and contains information on how to develop and test this action.
For info on how to release changes, follow [publishing-a-release](publishing-a-release.md).

The action is a JavaScript action that runs `dist/index.js` on the runner's Node.js 24 on every runner.

At runtime it downloads the `sentry` npm package, [Sentry CLI v4](https://cli.sentry.dev/), into the runner's tool cache and
calls it in-process through its typed SDK (see `src/cli.ts`). The version comes from the `sentry` devDependency in `package.json`.
To update Sentry CLI, bump that version and rebuild.

## Development

The action is written in TypeScript. See `src/main.ts` to get started.

Options to the action are exposed via `action.yml`, changes that impact options need to be documented in the `README.md`.

Telemetry for internal development is collected using `@sentry/node`, see `src/telemetry.ts` for utilities.

## Development steps

> [!NOTE]
> Contributors will need to create an internal integration in their Sentry org and need to be an admin.
> See [#Prerequisites](../README.md#prerequisites).

Members of this repo will not have to set anything up since [the integration](https://sentry-ecosystem.sentry.io/settings/developer-settings/end-to-end-action-release-integration-416eb2/) is already set-up. Just open the PR and you will see [a release created](https://sentry-ecosystem.sentry.io/releases/?project=4505075304693760) for your PR.

1. Create a branch
2. Make changes
3. If possible, add unit and E2E tests (E2E tests go in `.github/workflows/e2e.yml`)
4. Run `yarn install` to install deps
5. Run `yarn build` to build the action
6. Commit the changes and the build inside `dist/`

### Testing in a different repo

- Before the PR is merged, use `getsentry/action-release@<your-branch>`. It runs `dist/` from your branch.
- After the PR is merged, use `getsentry/action-release@master`.

## Testing

You can run unit tests with `yarn test`.

### Troubleshooting

- If the `verify-dist` action fails for your PR, you likely forgot to commit the build output.
  Run `yarn install` and `yarn build` and commit the `dist/` folder.
