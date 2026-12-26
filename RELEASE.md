# Making a release

Windows and Mac come out together, from one commit. Builds never publish anything; a release is always started by hand.

1. Changed `engine/requirements-whale.txt` or a model? Run `scripts/make_pack.py`, then `scripts/pick_wheel.py`: the list of first-run downloads with checksums.
2. Set the version in `package.json`, `package-lock.json` and `claude-plugin/.claude-plugin/plugin.json`, and write it in `CHANGELOG.md` under `## 0.5.0`. That text becomes the release notes, followed by `docs/release-notes.md`.
3. Push the commit to a branch named `release-0.5.0`. GitHub builds and tests both apps. Both runs must be green.
4. Move `main` forward to exactly that commit.
5. Start **Release a tested version**: `gh workflow run release.yml -f windows=<run> -f mac=<run> -f version=0.5.0`. It takes the files of those two runs, builds nothing new, and makes a **pre-release** with checksums. Installed apps ignore pre-releases.
6. Download both files and test them. Then make it the real release: `gh release edit v0.5.0 --prerelease=false --latest`. Windows PCs now update by themselves; Macs show a notice with a link.

**Going back:** installed apps only accept a higher number. Put the old code back, give it a new version, and release that.
To stop more PCs from updating while you decide, make the previous release the latest again: `gh release edit v0.3.1 --latest`.
