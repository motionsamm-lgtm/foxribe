# Foxribe on a Mac (beta)

For Macs with an Apple chip (M1 or newer) and macOS 14 or newer. It does not run on Intel Macs.

| Memory | What you get |
|---|---|
| 16 GB or more | Both models. They take turns and check each other. |
| 8 GB | One model, no second check. The app says so. |

Tested on GitHub's Macs with macOS 15 and 26. It should run on macOS 14, but this version was not tested there.

You need about 12 GB of free space. The speech models (about 9 GB on a 16 GB Mac) download once, inside the app.

## Install

1. Open the `.dmg` file and drag **Foxribe** onto **Applications**.
2. Open Foxribe from the Applications folder. macOS says it could not check the app. Click **Done**, not Move to Trash.
3. Open **System Settings**, then **Privacy & Security**. Scroll down to the message about Foxribe and click **Open Anyway**.
4. Confirm with **Open Anyway** and your password or Touch ID. You only do this once per version.

macOS asks because this beta is not registered with Apple. Right-click and Open no longer gets around this on macOS 15 and newer.

## Updates

The Mac app does not update itself. It shows "New version available" with a link. Download the new `.dmg`, drag it onto Applications and choose Replace. Your transcripts and models stay.

## Where things are

| What | Where |
|---|---|
| Transcripts, settings, models | `~/Library/Application Support/Foxribe` |
| Backups of transcripts | `~/Library/Application Support/Foxribe Backups` |
| Log | `~/Library/Logs/Foxribe` (menu **Help**, **Show Log in Finder**) |

The log holds times, settings and errors. It does not hold your words or the names of your recordings.

## Remove it

Drag Foxribe from Applications to the Trash. To remove your transcripts and models too, delete the folders above.
