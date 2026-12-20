# Mac Gallery Manager

Select videos in Photos or Finder and send them to your gallery. Photos
retrieves originals from iCloud as needed. The manager copies the files
to the server and removes the temporary export.

## Install

You’ll need Python 3, `osascript`, SSH and SCP on the Mac. Run the installer
from a checkout on that Mac.

```bash
./scripts/install-mac-manager.sh
```

Open `HLS Gallery Manager.command` in your home `Applications` folder.
Enter the hostname or IP, SSH username, remote gallery root and optional
SSH private-key path. The root is the directory that contains `media/`.
The manager adds `media/` to the path for you.

You can also supply the connection settings when installing.

```bash
./scripts/install-mac-manager.sh \
  --host videos.example.com \
  --user gallery-owner \
  --remote-root /var/www/html/videos
```

The SSH user needs write access to the server’s `media/` directory. The
media permission watcher also supports files uploaded by an administrator.

Connection settings live in
`~/Library/Application Support/HLS Video Gallery/manager.json`.
The manager saves the path to your key if you supply one. It doesn’t save
SSH or gallery passwords. SSH can reuse an open connection for ten minutes
after the last session closes. Its private control socket lives under
`~/.cache/hls-gallery-manager`.

## Photos and iCloud

1. Select videos in Photos and choose **Upload current Photos selection**.
   To send a whole album, choose **Upload a Photos album** and pick its number.
2. Allow Terminal to control Photos if macOS asks. You can change this in
   **System Settings → Privacy & Security → Automation**.
3. Leave space on the Mac for the selected originals. With optimized storage,
   Photos downloads any missing originals during export. The manager uses a
   temporary directory and cleans it up when the transfer finishes.

See Apple’s [Photos export instructions](https://support.apple.com/guide/photos/phtfa50fd1ec/mac).

## Finder and upload progress

Select **Choose video files in Finder** to pick one or more recordings.
The manager prints the current file number and size. SCP transfers it under
a temporary name. Once the transfer finishes, the manager renames the file
so the scanner can pick it up. If a filename already exists, the interactive
default is to skip it. Confirm replacement only if you intend to change
that copy.

Use **Browse server collection** to see queued, encoding and ready videos
in upload order. **View video details** shows the source size, dates,
duration, resolution and codec as they become available.

**View processing status** shows the current job, queue and finish estimate
when available. FFmpeg’s frames per second and speed describe the encode
after the upload. A file can have finished transferring and still be in
the queue.

## Command line

From a configured checkout, run the command for the task you need.

```bash
python3 tools/hls-gallery-manager.py photos-selection
python3 tools/hls-gallery-manager.py photos-album
python3 tools/hls-gallery-manager.py upload ~/Movies/example.mov
python3 tools/hls-gallery-manager.py list --sort upload-newest --page 1
python3 tools/hls-gallery-manager.py details 1
python3 tools/hls-gallery-manager.py status
```

## Remove a recording

Check the source shown in **View video details** before choosing **Delete a
source video**. The command-line equivalent below selects item 1. Check
the displayed path and type `DELETE` only if that’s the source you intend
to remove.

```bash
python3 tools/hls-gallery-manager.py delete 1
```

Deletion permanently removes the server’s source file. The next scan
removes the listing. Generated files follow the gallery’s
[cache cleanup rules](OPERATIONS.md#cache-cleanup).
