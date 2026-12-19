# Publishing `dsh-chat-findbar`

Release checklist for the maintainer. The package is prepared for the public npm registry and for the community DSH plugin catalog.

## 1. Create the public GitHub repository

Create `https://github.com/Maximalist1x/dsh-chat-findbar` and push this directory to it. Add the GitHub topic `dsh-plugin`. Create a `v1.0.0` tag/release after the first publish.

The package metadata already points at that repository:

- `repository`: `git+https://github.com/Maximalist1x/dsh-chat-findbar.git`
- `homepage`: `https://github.com/Maximalist1x/dsh-chat-findbar#readme`
- `bugs`: `https://github.com/Maximalist1x/dsh-chat-findbar/issues`

If the repository uses another owner or name, update all three fields in `package.json` before publishing.

## 2. Publish to npm

The package name `dsh-chat-findbar` was unclaimed on the public npm registry when this checklist was written (2026-12-20). Recheck immediately before publishing:

```sh
npm view dsh-chat-findbar name version
```

A 404 means the name is free. If it has been claimed, publish under a scope, for example `@maximalist1x/dsh-chat-findbar`, and update `package.json`, `README.md` and the catalog entry.

Then, from the package directory:

```sh
npm login
npm whoami
npm publish --dry-run
npm publish
```

`publishConfig.access` is already set to `public`. npm may ask for a one-time password if two-factor authentication is enabled. Confirm the published package and its packed file list:

```sh
npm view dsh-chat-findbar version dist.tarball repository
npm pack --dry-run
```

Install the exact version in a clean DSH profile:

```sh
dsh plugin --profile <profile> add dsh-chat-findbar@1.0.0
```

Then check that the Plugins page shows the plugin's English/Russian title and description, the Ctrl+F header button, and the search panel. A new npm version can take a while to become resolvable by DSH's installer; pinning the version and retrying is the safe check.

## 3. Submit to the dshmarket catalog

[dshmarket](https://github.com/dsh-market/dsh-market) is a community plugin market, not a DeepSeek-run registry. Its catalog is the [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) list. The same catalog is also served as a DSH plugin-market index at:

```text
https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json
```

That index is what users add to DSH's **Plugins → Discover → Index sources**; DSH itself ships no index source by default.

Fork `awesome-dsh-plugin/awesome-dsh-plugin`, copy this directory's ready entry

```text
contrib/awesome-dsh-plugin/Maximalist1x__dsh-chat-findbar.yml
```

to the catalog's `data/plugins/` directory, and open a pull request that adds that one file. Do not edit the generated READMEs by hand. The entry follows the [catalog contribution rules](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md): GitHub repository URL, `owner/repo` name, a valid category, a one-line English description ending with a period, and no comments.

After the PR is merged, the entry appears in dshmarket and in the CDN index. The catalog also requires the repository to be at least one day old and actively maintained; publishing npm first makes the install path testable before submitting.

## 4. Optional: DSH Discover without dshmarket

Native Discover only reads a plugin-index URL that a user adds in the profile. Users can add the community index above. A personal static `index.json` is only needed if you want a separate index; the format and reference generator are documented in [Plugin indexes](https://deepseek-harness.github.io/deepseek-harness/guide/plugin-market.md).

## Pre-release checks

- [ ] `node tests/host.test.mjs`
- [ ] `node tests/client-logic.test.mjs`
- [ ] `node --check index.js` and `node --check client.js`
- [ ] English is shown when DSH is in any non-Russian locale; Russian appears only for the `ru` locale.
- [ ] `locale/en.json` and `locale/ru.json` have correct metadata; metadata fallback is not used for another locale.
- [ ] `README.md` contains the upstream fork notice and the comparison with `dsh-content-search`.
- [ ] `LICENSE` preserves the upstream copyright and adds the fork's copyright.
- [ ] `files` in `package.json` includes every runtime file, locale, README and icon; run `npm pack --dry-run` to verify.
- [ ] The GitHub repository is public, has a `dsh-plugin` topic, and has a `v1.0.0` release/tag.
- [ ] A clean-profile install resolves and the panel opens with Ctrl+F.
