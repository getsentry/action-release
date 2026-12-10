#!/bin/sh
set -eux

NEW_VERSION="${2}"

# Move to the project root
cd "$(dirname "$0")/.."

# Bump the npm version without creating a git tag for it
# as craft/publish will take care of that
export npm_config_git_tag_version=false
npm version "${NEW_VERSION}"

# The build output contains the package.json so we need to
# rebuild to ensure it's reflected after bumping the version
yarn install
yarn build
