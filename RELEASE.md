# Making a release

Only a version tag makes a release. A push to `main` does not.

1. Changed `engine/requirements-whale.txt` or a model? Run `scripts/make_pack.py`, then `scripts/pick_wheel.py`: the list of first-run downloads with checksums.
2. Set the version in `package.json` and `claude-plugin/.claude-plugin/plugin.json`, and write it in `CHANGELOG.md`.
3. Commit, then: `git tag v0.3.0` and `git push origin main v0.3.0`.
4. GitHub builds the installer, runs the tests and publishes a **pre-release** with a checksum. Installed apps ignore pre-releases.
5. Download that installer and test it. Then make it the real release: `gh release edit v0.3.0 --prerelease=false --latest`. Installed apps now update by themselves.

**Going back:** installed apps only accept a higher number. Put the old code back, give it a new version, and release that.
To stop more PCs from updating while you decide, make the previous release the latest again: `gh release edit v0.2.6 --latest`.
