<h1 align="center"><img src="docs/images/banner.png" alt="Foxribe: fast, accurate transcription on your own computer" width="800"></h1>
<p align="center">Transcription for Windows and Mac that stays on your computer.<br>It listens twice, marks the words it is not sure of, and can cut the retakes out of a recording.</p>
<p align="center"><a href="https://github.com/motionsamm-lgtm/foxribe/releases/latest"><b>Download for Windows or Mac</b></a> · <a href="https://motionsamm-lgtm.github.io/foxribe/">Website</a> · <a href="CHANGELOG.md">What's new</a> · <a href="https://github.com/motionsamm-lgtm/foxribe/issues/new/choose">Report a bug</a></p>

![A transcript with the doubtful words underlined](docs/images/transcript.png)

- **Free, no account, no upload.** After one download it works without internet.
- **Shows its doubts.** Two different speech models listen. Where they disagree, the word is underlined, and you hear it and settle it with one key.
- **Edits like a text.** Click a word to hear it. Edits save themselves and the original stays.
- **Folders** for your jobs and clients. Search looks through all of them.
- **Exports** TXT, SRT subtitles, and JSON with a time for every word.
- **Trims.** Finds retakes, false starts, fillers and long pauses, and makes a cut for Premiere Pro (beta).
- **Works with Claude**, if you want. Off until you turn it on.

## Install on Windows

1. Download `Foxribe-Setup-…-x64.exe` from the [latest release](https://github.com/motionsamm-lgtm/foxribe/releases/latest) and open it.
2. Windows says **"Windows protected your PC"**, unknown publisher. That is because the installer is not signed; a certificate costs money every year. Choose **More info**, then **Run anyway**. You can [check the file](#is-the-installer-safe) first.
3. Open Foxribe and press **Download**. Drop a recording in. It starts as soon as the first model is there, and the second one comes while you work.

Updates install themselves when nothing is being transcribed.

## Install on a Mac (beta)

You need an Apple chip (M1 or newer) and macOS 14 or newer.

1. Download `Foxribe-Mac-…-arm64.dmg` from the [latest release](https://github.com/motionsamm-lgtm/foxribe/releases/latest), open it, and drag Foxribe onto **Applications**.
2. Open Foxribe. macOS blocks it, because it is not registered with Apple. Click **Done**.
3. Open **System Settings, Privacy & Security**, scroll down and click **Open Anyway**. You do this once per version.

The Mac app tells you when there is a new version and gives you the link. It is tested on GitHub's Macs with macOS 15 and 26, but hardly on people's own Macs yet. [More about the Mac version](docs/MAC.md).

## What you need on Windows

| | |
|---|---|
| Windows | 10 or 11, 64-bit |
| Graphics card | NVIDIA with 6 GB or more for **Best**. With less memory, or without an NVIDIA card, it works with one model. On the processor alone it is much slower. |
| Memory | 16 GB recommended |
| Installer | about 1.2 GB |
| First model | 3.1 GB: enough to start |
| Second model | 7.3 GB, only on PCs that can run it |
| Quick model | 1.6 GB, only when you use **Fast** |
| Free space | about 20 GB for everything |

## Use it

1. **Drop in** audio or video. Choose **One voice** or **Several people**.
2. Choose how: **Best** (two models check each other), **Balanced** (one careful model) or **Fast** (a quick draft).
3. **Read.** `N` goes to the next doubtful word, `A` takes the other version, `K` keeps yours, `R` plays it. A small **+** marks a spot where a word may be missing.
4. **Export**, or open **Trim**.

A **names list** helps with names and brands: a listed name can only replace a word that sounds like it. Speaker labels are optional.
More keys: `Space` plays and pauses, `[` and `]` change the speed, `E` edits the line, `Ctrl+F` searches and replaces, `Ctrl+Z` undoes.

### Folders

![Folders in the sidebar, with the menu that moves a transcript](docs/images/folders.png)

Drag a transcript into a folder, right-click it, or select several and move them together. A new recording goes into the folder you have open. What Claude transcribes goes into the folder **Claude**. Deleting a folder never deletes transcripts: they go to **Unsorted**.

### Trim

![The Trim screen with a list of retakes, pauses and fillers](docs/images/trim.png)

Tick what should go and press **Play the trimmed version** to hear the result. The export moves every cut to a quiet spot in the sound and writes an XML that points to your original recording. Then the app listens to the trimmed version again and tells you if a word was clipped, lost or repeated. In Premiere: **File, Import**.

**This export is a beta.** It follows Premiere's format and is checked by tests, but it has hardly been used in real projects. Watch the result once.

## With Claude

![Claude in the settings](docs/images/claude.png)

1. In Foxribe: **Settings, Claude**. Turn it on and press **Connect** for Claude Code or the Claude desktop app. Your Claude settings are backed up first and other connections stay.
2. Start a new Claude Code session, or quit the Claude app completely and open it again.
3. For Claude Code there is also a plugin that teaches it how to work with Foxribe:
   ```
   /plugin install foxribe --marketplace motionsamm-lgtm/foxribe
   ```

Then ask, for example:

- *Transcribe C:\Videos\interview.mp4, two people are talking.*
- *Check the doubtful words in my last transcript.*
- *Find where I talk about prices, in all my transcripts.*
- *Find the retakes and long pauses in this recording and show me the cut list.*
- *Make subtitles for every video in this folder.*

Claude can read, search, transcribe, export, sort transcripts into folders, and prepare a trim after you approve its list. It can **not** change a transcript: for a doubtful word it suggests an answer, and you accept or refuse it. It cannot delete transcripts or folders, and it cannot change or delete recordings.

## Privacy

- **Your audio and video never leave your computer.** The app has no account, no statistics and no tracking.
- It goes online for two things: downloading the models (from Hugging Face, PyTorch, Python and GitHub) and looking for updates on GitHub.
- **Only if you connect Claude:** the text of a transcript and its file name go to Claude when Claude reads them. The audio does not.
- **Only if you report a bug:** you see the whole report first, and your browser opens it on GitHub, where you send it yourself. Transcripts, file names and folders are left out.
- On Windows, transcripts are in `%APPDATA%\Whale Local`, and the last 5 automatic backups in `%LOCALAPPDATA%\WhaleLocal\Backups`. **Settings, Your data** opens both. Removing the app leaves them there. For the Mac, see [its page](docs/MAC.md#where-things-are).

## How good is it?

Honest numbers from our own tests, on an NVIDIA card with 8 GB:

| Test | Wrong, missing or extra words |
|---|---|
| Clear English with known text: computer voices and audiobooks, some with noise, 1,630 words | 0.4% |
| Real recordings of people talking to camera in English, compared with another paid service, 1,601 words | about 2% differ |
| Group conversations in English, five recordings, 5,166 words | about 7% differ, from 3% to 15% per recording |

What it does not do well:

- **People talking at the same time**, bad microphones and strong accents give more mistakes.
- **Not every mistake is marked.** In real recordings only about a third of the differences were underlined. Read the text when it matters.
- **The second model knows 28 languages.** For others, such as Urdu, only one model listens, few mistakes are marked and there are more of them.
- **Speaker labels** can be wrong, most of all with short answers and similar voices.
- **Trim** finds takes that repeat the same words. A new take in other words you have to spot yourself.

## Questions

**Is it really free?** Yes, and the code is open, under the MIT licence.

<a id="is-the-installer-safe"></a>**Is the installer safe?** It is built by GitHub from the code on this page, and every release has a checksum. In PowerShell, `Get-FileHash .\Foxribe-Setup-0.5.0-x64.exe` must show the same code as the `.sha256` file of that release. On a Mac: `shasum -a 256 Foxribe-Mac-0.5.0-arm64.dmg`.

**Something does not work.** In the app, choose **Help, Report a bug**. Without a GitHub account, use **Copy report**. Security problems go [here, in private](SECURITY.md).

**The download stopped.** It goes on by itself when the internet is back, also after a restart. It never starts over.

**It says the second model could not run.** Most often the graphics card was full. Close games and video programs, then transcribe again.

**I have an NVIDIA card but it uses the processor.** Install the newest NVIDIA driver and restart.

**Was this called Whale Local?** Yes, until version 0.3.0. It is the same app: updating keeps your transcripts, models and Claude connection. Only the folders with your data keep the old name. The modes Whale, Dolphin and Cheetah are now Best, Balanced and Fast.

**How do I remove everything?** On Windows: uninstall it. To free the space of the models too, delete the folders `Models` and `Second` in `%LOCALAPPDATA%\WhaleLocal`. Your transcripts and their backups stay, until you delete them yourself.

**Intel Macs or Linux?** No. Only Windows, and Macs with an Apple chip.

## For developers

Electron window, Python engine. `setup_dev.bat` prepares this folder (Python 3.12 and Node.js needed), `start_dev.bat` opens the app. How a release is made: [RELEASE.md](RELEASE.md). Tests are in `bench`.

It stands on Whisper, faster-whisper, Qwen3-ASR, FFmpeg and more: [all parts and their licences](THIRD_PARTY.md).
