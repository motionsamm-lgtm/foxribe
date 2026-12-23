# Releasing Whale Local

Every push to `main` builds an installer and publishes it as the latest release. Installed apps pick it up by themselves.
The version is `major.minor` from `package.json` plus the number of the workflow run (0.2.0 becomes 0.2.6, 0.2.7, ...).

## Before a release
1. If `engine/requirements-whale.txt` or a model changed: `engine\.venv\Scripts\python scripts\make_pack.py` (list of first-run downloads with checksums).
2. `build\venv\Scripts\python scripts\build_engine.py`, then `npm run dist:win`: the installer in `release\` must stay under 2 GB.
3. `node bench\test_model.js`

## Going back to the old version
The code before v2 is tagged `before-v2`. It must go out under a **higher** number, because installed apps ignore lower ones.

```
git switch main
git pull
git restore --source=before-v2 --staged --worktree -- .
npm version 0.3.0 --no-git-tag-version
git commit -am "Go back to the version before v2"
git push origin main
```

- The next release is then 0.3.x and installs over 0.2.x. A later v2 needs 0.4.0.
- Transcripts stay. The old app shows v2 transcripts, but not the edits made in v2 (`edits.json` stays on disk) and no marks.
- To only stop more PCs from updating while you decide: `gh release edit v0.1.5 --latest` and `gh release delete v0.2.x`. This does not bring back the old version where 0.2.x is already installed.
- The downloaded models stay in `%LOCALAPPDATA%\WhaleLocal` and can be deleted by hand (about 12 GB).
