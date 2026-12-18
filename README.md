# OmniEye

OmniEye is a self-hosted application for monitoring network cameras, recognizing enrolled people, recording attendance and tracking desk occupancy. Administrators can place cameras on editable 3D building plans and monitor server resources.

## Static landing page

The [docs](docs/) directory contains a standalone copy of the public landing page. Open `docs/index.html` directly or upload the contents of `docs/` to a static host. Keep the `landing/` folder beside `index.html`. The page uses relative asset paths and sample data. It requires no API, database or build step on the host.

For GitHub Pages, open **Settings → Pages**, choose **Deploy from a branch**, select **main** and **/docs**, then save. The public buttons link to the GitHub project. The application version still links to the admin console.

After editing the landing page in `apps/admin`, run `npm --prefix apps/admin run export:landing` from the repository root and commit the updated `docs/` files.

## Run locally with Docker Compose

Install Bash, Docker and a recent version of the Docker Compose v2 plugin or later. The first build requires internet access. Docker provides Rust, Node.js, PostgreSQL and FFmpeg.

```bash
./omni setup
./omni run
./omni smoke
```

Open the [landing page](http://localhost:8080) or the [admin console](http://localhost:8080/console.html). Use the primary administrator key for initial access and individual accounts for team members. The `app` service hosts the console and API. PostgreSQL runs in `db` with no published database port. Vision runs on demand and exits when its benchmark finishes.

Use this development setup on a trusted system. The panel listens on `0.0.0.0` at `OMNI_PORT` (default 8080). From another device, use the host IP, for example `http://192.168.1.20:8080/console.html`. To allow hostnames, set `PANEL_HOSTS=server,panel.example` without port numbers in `.env` and run `./omni run`. Restrict access to trusted devices.

| Command | Purpose |
|---|---|
| `./omni admin-key` | Print the confidential administrator key in the host terminal |
| `./omni check` | Create missing configuration and validate Compose without a running daemon |
| `./omni setup` | Pull the database image and build the application and processing tools |
| `./omni run` | Build and start services in the background and wait for health checks |
| `./omni update` | Pull newer images, rebuild from local source and restart services without changing Git files |
| `./omni status` | Show container status |
| `./omni logs app` | Follow application logs. Omit `app` for all services |
| `./omni restart` | Restart using the existing configuration |
| `./omni stop` | Stop services |
| `./omni down` | Remove containers and the network while retaining database data |
| `./omni backup` | Back up the running database to `backups/` using `pg_dump` |
| `./omni test` | Run panel tests during the build and Rust tests in a temporary container |
| `./omni smoke` | Check the panel, API health and camera listing after startup |
| `./omni probe` | Show the container architecture and available processing capacity |
| `OMNIEYE_WORKERS=2 ./omni bench` | Benchmark image conversion with an optional worker limit |

Back up the database before upgrading. Keep `.env` safe. It contains the randomly generated database password. Editing the file alone leaves the password in an existing database unchanged. Run `./omni run` after configuration changes.

### Users and activity

In the server console, an administrator assigns each user a name and role. Copy the random 256-bit key when creating or rotating it. The users table stores only its SHA-256 hash. Role changes, key rotation and account deactivation invalidate existing sessions on the next request. An open stream may continue until it disconnects. Administrators cannot edit their own accounts. The primary administrator (ID 0) is managed through the environment file.

- **Viewer** can view events, attendance and shift reports, export Excel files and use the people and group directory to filter reports.
- **Attendance officer** also has access to shift scheduling, the calendar and corrections.
- **Administrator** has access to all sections, including cameras, enrollment photos and account management.

The activity table shows the latest 100 successful sign-ins, data change requests and role-based denials in Tehran time. It records the path, method, name, ID and outcome. Request bodies are excluded. An unknown result means the final status was never recorded. Older activity records have no automatic cleanup.

### Administrator sign-in

The management script generates a random 256-bit key in `.env` on first use. Run `./omni admin-key` and enter the key in the sign-in form. Keep the key and `.env` private. To rotate the key, replace `ADMIN_KEY` with the output of `openssl rand -hex 32` and run `./omni run`. The standalone HTML version has no server connection or sign-in form.

Each session uses an HttpOnly, SameSite=Strict cookie scoped to `/api` and lasts up to eight hours. The application stores up to 32 simultaneous sessions in memory. Restarting `app` clears them. After expiry, the next server request opens the sign-in form. Use **Sign out** to end a session. HTTP traffic is unencrypted. For remote access, use a VPN or HTTPS and restrict direct access to the application port.

Run `./omni smoke` to check unauthenticated access, rejection of an invalid key, sign-in, camera listing and session invalidation after sign-out.

### Webcam enrollment

In **People and groups**, select **Webcam** and grant camera access. The preview is mirrored. Directions follow the perspective of the person facing the camera. Turn slowly and pause at each angle. After two consecutive detections of a new direction, the form automatically keeps the higher-quality frame. A check mark means the form already contains a photo for that direction.

Pose estimation uses the eyes, nose and mouth and can make mistakes. The webcam stops after all nine directions are captured. You can save with fewer directions. Select **Save person** to finish.

The browser sends up to two live frames per second and the photos in the form to the panel server for pose checks. These checks do not store frames, match identities or create attendance events. Leaving the form, hiding the tab or reaching 20 photos stops the webcam.

### Camera management and image tests

In **Cameras**, select **Add camera** and choose a camera type. Older camera records default to network cameras.

#### Local webcam

Start the webcam and grant access. If several cameras are available, switch devices after connecting. You can preview video without an RTSP address or a saved camera record. Draw zones on the live video, enter the camera name and role, then save.

- On the host, use [localhost](http://localhost:8080/console.html). On other devices, use a valid HTTPS connection. See [browser requirements for webcam access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).
- The local preview stays in the browser. The browser requests no microphone access. The standalone version stores reference images locally.
- Hiding the tab or leaving the camera page releases the webcam. Device selection is local to the browser. Opening the settings on another device uses that device's webcam.
- Server monitoring and automatic attendance recording require network cameras.

#### Test webcam recognition

In the connected console, enroll authorized photos and wait until they are ready for recognition. Start a local webcam in the camera form. You can run this test before saving the camera. **Test recognition** stops the webcam and sends one frame to the server. The test stores no image or attendance event in the database. Close the result to clear the image from the page.

The test checks the entire frame independently of zones. It matches up to ten faces using the monitor's model and threshold, then displays suggested names and similarity scores. The server processes one test request at a time. The first application build downloads the models. The first request loads them into memory. The worker exits after 60 idle seconds. The standalone HTML version has no recognition test.

#### Continuous webcam recognition

Start the webcam and select **Continuous recognition**. The browser waits for each response before sending another frame, up to two frames per second. Processing time and network latency determine the actual rate. The live preview and the latest processed frame appear separately. Names, bounding boxes and the capture timestamp belong to the processed frame.

**Stop recognition** stops uploads and clears the result. The preview continues until you stop the webcam. Switching devices or a failed request stops recognition. Hiding the tab also stops the webcam. This full-frame test saves no images, new embeddings or attendance events.

#### Network cameras

Open ONVIF discovery in **Cameras** and enter the start and end of an authorized private IPv4 range. The server accepts up to 256 addresses and uses WS-Discovery over UDP 3702. This stage sends no passwords. Cameras may be missing if discovery is disabled or the network blocks discovery traffic.

Each row lists the ONVIF service port and RTSP port separately. The streaming port comes from the stream URI or `GetNetworkProtocols`. If authentication is required, enter the credentials for that camera and test the connection. An unknown port means the device did not report it. If no stream path is available during import, the panel tries the root path on the reported port or the default port 554.

In the camera accounts section, give each credential pair a label and add the account. To test it automatically during discovery, specify the exact camera IP. Without an IP, select the account manually in the camera row. Green means an image was received, yellow means authentication is required or failed, red means image retrieval failed and blue means a check is in progress. Use the row's connection test to retry. Discovery alone saves no camera. After a rejected sign-in, the panel does not try another account. Closing the dialog clears temporary accounts. Successful imports store accepted RTSP passwords encrypted when required.

For Dahua cameras, the direct test checks channel 1 independently of ONVIF sign-in. If the port has changed, enter the full stream address manually. An example main stream is `rtsp://192.168.1.20:554/cam/realmonitor?channel=1&subtype=0`. Set `subtype` to 1 for the secondary stream. Enter credentials only in the camera's sign-in fields.

Select one or more rows and import the selection, or import all new IPs. Bulk import skips duplicate IPs. Once a frame arrives, the panel saves the camera as active with an IP-based name and the selected role (Presence by default). Failures are independent. Complete missing details and retry failed rows. Use manual setup for another channel on an existing IP.

Select a result or enter an IP such as `192.168.1.20` to request ONVIF stream paths and test the first one. Specify the ONVIF service port if needed, for example `192.168.1.20:8080`. It can differ from the RTSP port. ONVIF credentials apply to that lookup only. Choose another profile if several are available. If ONVIF returns no path, the panel tries the default RTSP path on port 554. You can also enter the stream address manually.

Enter a name, role and stream address such as `rtsp://192.168.1.20:554/live`. After a short typing delay the panel requests an image without credentials. If authentication is required, fill in the separate username and password fields and verify the image. You can open those fields manually after a generic error. Receiving an image enables **Save camera**. The server verifies retrieval again before saving a new address or credentials.

Use **Retest and change credentials** to update a saved camera's password. Editing names or zones keeps the current credentials. Changing the address prevents the old password from being sent to the new destination. Standalone HTML cannot check connections or store passwords.

The server encrypts passwords with AES-256-GCM in a separate database column. The management script creates `CAMERA_KEY` in `.env` if missing. Keep this key separate from database backups. Losing it requires re-entering camera passwords. Use HTTPS or localhost for credential entry. During a connection, FFmpeg process arguments contain the authenticated URL and may be visible to users who can inspect server processes.

Turn off **Active** and save to suspend image retrieval, previews and event recording. Settings, zones and history remain available. Enabling a camera does not launch the monitoring command. Status changes require no environment edits or restart.

On first startup after upgrading, older cameras without an explicit status inherit their state from the legacy `CAMERA_HOSTS` list. If the list was empty, enable those cameras in the panel. This migration leaves new cameras and records with an existing status alone.

The container must be able to reach the camera. Only numeric `channel` and `subtype` query parameters are supported. Keep secrets out of URL paths. The test retrieves one frame using FFmpeg over RTSP/TCP with a ten-second timeout. PostgreSQL stores the saved zones and any reference image. Standalone browser data is never transferred automatically.

### Live preview

Open a saved, active network camera to start its preview. The status and receipt time refer to this session. Draw directly on the live view and save the camera to apply changes.

- FFmpeg targets 4 FPS at the RTSP stream's resolution for both live video and JPEG snapshots. Processing is limited to 16,777,216 pixels and each live frame to 16 MiB. Click the dashboard dimensions or **Download full-resolution image** in the preview to save a snapshot. Stored reference images may be compressed or resized.
- ONVIF profiles are sorted by reported pixel count, highest first. Existing stream URLs stay unchanged. Choose the main stream for more detail. Higher resolution increases bandwidth and archive storage. The browser requests fresh frames sequentially. Actual throughput depends on the camera, network and CPU.
- Viewers of the same stream share processing. Hiding the tab stops requests. Idle connections normally close after about four seconds. A stalled stream has a ten-second frame read timeout.
- Retries back off from one to thirty seconds. Disabled cameras are excluded from retries.
- With `PREVIEW_LIMIT=auto`, Compose uses half the container's available parallelism, bounded to 1–16 FFmpeg processes. Single-frame tests share this capacity. To override it, set a value from 1 to 32 in `.env` and run `./omni run`. This limits process count and cannot guarantee a CPU usage level.
- `./omni test` covers generating and reading synthetic FFmpeg frames. Test real RTSP connections separately.

### Live dashboard

Open **Monitoring** to view active network cameras. The default layout shows up to four cameras per page, subject to `PREVIEW_LIMIT`. The list refreshes every 20 seconds. Pausing, hiding the tab or changing pages stops requests for previous streams. Connections may remain open briefly for reuse.

- Time and FPS reflect frames received by the browser. Stale images disappear and the panel shows a waiting state or connection error.
- Face recognition checks the latest fresh frame of each visible camera in turn. Suggested names, similarity and result time appear under the image. Analysis can lag behind playback. Dashboard matching covers the entire frame and records no attendance events.
- Run the separate monitor for zone-based attendance. When FFmpeg capacity is full, a snapshot of a playing camera uses its next preview frame. Cameras outside the current page may have to wait for a free slot.

### People and groups

Create groups in **People and groups**. Each person has a name, an optional group and up to 20 photos. The panel accepts JPEG, PNG and WebP files up to 10 MB and converts them to JPEG with a maximum long edge of 768 pixels. Save before switching people or returning to cameras.

Combine any of these photo sources within the 20-photo limit, including existing photos.

- **Upload** one to 20 files at once or in batches.
- **Webcam** captures different head poses automatically on localhost or HTTPS.
- **Registered camera** supports **Take photo** and **Auto capture camera angles**. Start live preview with one person in view. For each of up to four directions per session, the panel compares two consecutive samples and crops the better original frame. Review all photos before saving.

Include one face per frame. The preview closes after the twentieth photo. To replace one, remove it and add another. **Save person** starts background processing. The form stays open for people with photos and updates each photo's status.

- Unsaved photos exist only in the form. Queued photos have no result yet.
- A person becomes eligible for matching when at least one photo is ready. This status does not guarantee accurate matches.
- Replace photos with no face, multiple faces or an image error with a clear single-face photo and save again.
- Closing the page leaves saved photos processing. Startup also checks pending photos. If a photo stays queued, inspect `./omni logs app`.

Remove all members before deleting a group. Deleting a person also removes associated events, photos and embeddings. Photos in PostgreSQL and backups have no application-level encryption. Use only authorized test data.

At API startup, `apps/api/src/001_directory.sql` creates the vector extension and missing tables. Run `./omni backup` before upgrading an existing database. Embeddings are stored by photo, model and model version.

## Optional native development

### Vision

Use stable Rust 1.88+ and a native linker. Build for each OS and architecture without target-cpu=native.

```sh
cargo test
cargo run --release -- probe
cargo run --release -- bench
OMNIEYE_WORKERS=2 cargo run --release -- bench
```

The default budget uses available parallelism minus one, bounded to 1–8.
A positive override is limited to available parallelism. This is a starting point, not CPU affinity or automatic tuning.
The benchmark compares one worker with the configured budget on RGB8 to planar float conversion at 640×640. It excludes video decoding, inference and I/O.

### Admin

Use Node 24 and npm in `apps/admin`.

```sh
npm install
npm test
npm run build
npm run dev
```

Alternatively open dist/OmniEye.html directly. Local storage for file URLs varies by browser.
Use only non-sensitive test data. Camera addresses, roles, compressed reference images and normalized rectangles are stored in browser localStorage without encryption. Never put secrets in stream paths. Switching cameras discards unsaved edits. Check zones after replacing an image.


## CPU face embeddings

After `./omni run`, the application processes queued photos in the background. The first build downloads OpenCV, [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) and [SFace](https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface), then verifies the model files against their SHA-256 checksums. The worker reads images from local PostgreSQL. Processing saved photos requires no camera.

- Run `./omni encode` to retry photos missing an embedding for the current model version, including previously rejected photos. OpenCV defaults to one thread. Use `OMNIEYE_WORKERS=2 ./omni encode` to change it.
- Default YuNet enrollment requires exactly one face at a detection threshold of 0.90. After alignment, the encoder stores a 128-dimensional unit vector in `face_embeddings`. Validate this threshold with data from your installation.
- The output reports successful inserts as `stored`, inserts skipped after concurrent changes as `skipped` and rejected photos as `rejected`. It prints the photo ID and rejection reason. Automatic processing skips previously rejected photos for the same model version.
- Treat embeddings and photos as sensitive data. Limit access to the database and backups.

### Integration tests

`./omni integration` creates a separate Compose project with a temporary in-memory database and no published ports. It covers sign-in, group and person management, rejection of images without faces, SFace inference with synthetic landmarks, embedding insertion, matching, duplicate event suppression, repeated runs, revision conflicts and cascading deletion. Test services are removed on exit. Evaluating recognition accuracy requires real, labeled images.

## Experimental attendance monitoring

Back up the running database with `./omni backup` before upgrading. Run the integration tests, start the new version and register authorized cameras and people in the panel.

```bash
./omni monitor
```

The monitor runs in the foreground. Press Ctrl+C to stop it. Only one monitor can run per database. In **Attendance and reports**, open recent events and refresh to see the latest 100 entries in Tehran time.

### Scheduling and frame processing

- Each camera has at most one outstanding job. `MONITOR_WORKERS` (default 3, range 1–16) and `PREVIEW_LIMIT` bound concurrency. `OMNIEYE_WORKERS` controls image-processing threads.
- When capacity allows, every camera uses a shared stream. Otherwise, the first cameras in ID order receive half the available slots, rounded down. Others use snapshots or existing previews. Target delays after job completion are 0.25 seconds for persistent streams and 2 seconds for other cameras. Network latency, queues and full capacity can extend these intervals. Streams may close after four idle seconds.
- The dashboard and monitor compare JPEG hashes, then check local changes in a grayscale image at one-eighth resolution. A change in at least five pixels in an 8×8 block with a brightness difference of at least 12 (7 during confirmation) triggers analysis. Comparison uses the last analyzed frame. Subtle movement or poor lighting can cause missed detections. The system can periodically recheck a stationary subject on a new JPEG. An identical frame cannot independently confirm attendance. The dashboard reuses cached boxes. Camera revisions, gallery changes and disconnects trigger reevaluation.
- ByteTrack links faces between samples. A track ID alone cannot authorize an event. After confirmation, repeated matching of the same crop in the same zone can be skipped for up to two seconds. Archive selection favors larger, brighter, sharper crops and retains the corresponding original frame.
- Each worker refreshes its in-memory embedding cache at most once per second using person revisions and photo IDs. PostgreSQL holds the authoritative photos and embeddings. The monitor logs analyzed and skipped frame counts for current camera states every minute.

### Overhead cameras

1. Open **Cameras → Overhead camera placement**. Enter camera height, eye height and horizontal distance to the intended crossing point. The estimate applies to that point only. Check it with a walking test in both bright and dim light.
2. In **People and groups**, start with a front view, both sides, chin up and down, downward turns and wider turns. Use **Registered camera** to add examples from each relevant mounting angle. Angles are estimated from landmarks. Stop if both eyes stop being visible. Fewer clear images can work better than filling all 20 slots.
3. Enable **Face recognition** and **People detection** on each relevant camera. Desk areas can also supply body detections. Run the monitor for unattended operation. ByteTrack links bodies within one camera. Two direct face matches on the same body allow up to five seconds of continuity on desks and the building map when the face disappears. Missing tracks, overlapping bodies, a conflicting identity or a sampling gap over three seconds break continuity. A map sighting still expires 15 seconds after its last update. A Tracked label on the map marks an inferred identity. Only direct matches count for attendance.
4. Enable face archiving for review. In **Archive**, open a frame, verify the highlighted person and proposed crop, then select an existing profile and **Approve and add**. An unverified track suggestion can preselect a profile for an unmatched face. Decline by closing the dialog. Only explicit confirmation changes the profile. Approved photos persist independently of archive retention. Check the enrollment result in **People and groups**.

The monitor scores size, detector confidence, landmark geometry, light and sharpness. It skips very small or heavily clipped faces and extreme exposures. Within a 1.5-second window it skips a face below 55% of its recent peak quality for that track and zone. The archive keeps the best eligible crop from each confirmation burst with its original frame.

### Optional model comparison

The standard deployment keeps YuNet, SFace and NanoDet. Supply trusted, licensed ONNX files in a private directory outside the repository to test other models. The following input contracts are required.

- `scrfd.onnx` uses 640 × 640 input and nine or fifteen ordered outputs for scores, distances and five landmarks.
- `arcface.onnx` uses RGB and `adaface.onnx` uses BGR. Both expect aligned 112 × 112 inputs normalized to [-1,1] and a 512-element first output.
- Optional `yolo.onnx` uses 640 × 640 RGB input with decoded COCO output [1,84,8400] before NMS.

Use separate authorized local photos under `gallery/<person>/` and `query/<person>/`. Include unseen people only in query. Use one face per image. Pick trial thresholds for each model and compare correct matches, missed detections, wrong identities, false accepts and median processing time. Use a separate held-out set before rollout. The benchmark uses single-image matching without tracking or attendance writes.

```bash
docker compose --profile tools build encoder
docker compose --profile tools run --rm --no-deps \
  -v "$OMNI_MODELS_DIR:/models:ro" -v "$SAMPLES:/samples:ro" encoder \
  python compare_models.py /samples --arcface "$ARC_TRIAL" --adaface "$ADA_TRIAL"
```

Omit a trial flag to skip that model. For optional deployment set `OMNI_MODELS_DIR` to an absolute path, `FACE_MODEL` to `arcface` or `adaface`, `FACE_FINGERPRINT` to the corresponding printed digest and `MODEL_THRESHOLD` to the validated threshold in the local environment. Set `OBJECT_MODEL=yolo` to use YOLO. Stop the old monitor first and use the same override for the app, encoder and monitor.

```bash
docker compose -f compose.yaml -f compose.models.yaml up -d --build --wait
docker compose -f compose.yaml -f compose.models.yaml run --build --rm monitor
```

The app queues fresh embeddings from existing photos. Wait for photo status to become ready before starting monitoring. Model and fingerprint separate the galleries. Unknown-face deduplication retains its SFace signature. To return to defaults, stop the optional monitor and use `./omni run` and `./omni monitor` without the override.

### Matching and event rules

- The center of a face box must fall inside an attendance zone. The first zone in list order wins if zones overlap. Give zones distinct names per camera. With no zones, the entire image qualifies.
- The default YuNet face detection threshold is 0.80 for live frames and 0.90 for enrollment. For a face turned left or right, a below-threshold best match can trigger a second check using a mirrored aligned crop. The runner-up margin includes results from both views. Include left and right three-quarter portraits with both eyes visible and a photo from the usual entrance camera angle.
- Matching uses each person's highest cosine similarity across photos for the current model version. The default `MATCH_THRESHOLD` in `.env` is 0.55. The best match must lead the runner-up by at least 0.05. These values are experimental. Evaluate false accepts and false rejects with authorized images under local conditions before relying on reports.
- The same person and profile revision must match in the same zone in two of up to three samples. The first sample must contain a face in range. A third sample is requested only when a person matches in exactly one of the first two samples. The event stores the lower of the two matching scores.
- Duplicate events for the same person, camera, role and zone name are suppressed for 60 seconds. A longer stay may produce another event. The camera role determines entry, exit or presence. The system does not measure direction of travel.
- Events store the timestamp, person ID, camera details, zone, model version and similarity. The event table excludes live images and unknown face embeddings. Reports use the person's current name. Deleting a camera preserves past events. Deleting a person removes that person's events.

## Attendance reports

Open **Attendance and reports → Attendance report**. Choose dates using the browser calendar. The range includes both full days in Tehran time. The panel displays Gregorian dates in day, month, year order. Filters and results use each person's current name and group.

- Generate the report for daily summaries, event details and total time per person. Only days with events appear. Review counts are calculated separately for each person and day.
- Each entry pairs with the next exit for the same person on the same day. Breaks between sessions are excluded. A repeated entry keeps the original start time. A presence event alone contributes no duration.
- Unpaired entries, unpaired exits and repeated entries require review. Check event details for visits across midnight because the daily report does not pair them automatically.
- Excel export includes all pages of the current report in two worksheets. The numeric attendance column contains minutes for summation. If the result exceeds 20,000 events, narrow the date range or filters. The server rejects oversized reports to avoid returning incomplete results.

## Shift schedules

In **Attendance and reports → Shift schedules**, set the name, dates, start weekdays, hours, arrival grace period and members. Filter by group and select the current list to assign multiple people. Later group membership changes leave saved assignments intact.

- Times use Tehran local time. An end earlier than the start indicates an overnight shift. The shift start determines the weekday and reporting date. Each person can start one shift per day. Shifts cannot overlap.
- A schedule spans up to 366 days. The number of days multiplied by the number of people cannot exceed 200,000. Editing or deleting a schedule affects its historical reports while preserving original camera events.
- **Shift report** supports filters for date, person and current group. The two-sheet Excel export includes numeric durations in minutes. Each request processes at most 20,000 event rows and shifts without events combined.
- The review window spans up to two hours before and after the shift. When adjacent shifts are less than four hours apart, the midpoint divides their windows. An exit at the boundary belongs to the earlier shift and an entry to the later shift.
- After the window closes, attendance is the sum of paired entry and exit periods. The first entry determines lateness after the grace period. The last exit determines early departure. Overtime includes recorded presence within the review window but outside scheduled hours. Breaks are excluded.
- Unfinished shifts, repeated or incomplete events, presence-only records and attendance entirely outside the shift are excluded from totals. A closed window with no events indicates possible absence. The calculation does not account for camera outages or overtime approval. Review questionable cases against the original events.

## Calendar and corrections

Open the calendar and corrections tab under **Attendance and reports**. Enter a holiday title or reason for each change. Filter history by date range and person. Cancel a change from its row. History retains creation and cancellation times in Tehran time. The shared administrator account cannot distinguish individual operators.

- Enter public holidays manually for everyone. Full-day leave and business trips apply to one person and take precedence over public holidays. Ranges include both dates and span up to 366 days. Cancel individual days separately. Conflicting personal entries or overlapping public holidays cause the entire request to fail.
- Calendar status applies to the shift start date. Shift reports and Excel exclude these exceptions from absence and work totals. Attendance during an exception is flagged for review. Counts cover scheduled shifts only. Daily reports still show entries and exits.
- To add a missing event, choose the person, date, time and event type. To correct or exclude a camera event, choose the person and day, then select the original event. Time changes must stay on the same day. Cancel an existing correction before replacing it.
- Recent events show original camera data. Attendance reports, shift reports and Excel exports apply active corrections. Event details distinguish manual additions and corrections and omit similarity scores for them. Regenerate reports to see changes. Deleting a person also removes their personal calendar and correction history.

### Alerts

The notification bell refreshes every 30 seconds. New items trigger a brief in-panel notification. Filters and read status are local to each account in the current browser. The list shows current conditions.

- All roles can see up to 500 shift alerts for today and the previous two days in Tehran. Arrival after the grace period counts as late. No events after the review window closes indicates possible absence. Manual corrections and calendar exceptions apply. Check monitoring health before drawing conclusions.
- Administrators see alerts for active RTSP cameras. After `./omni run`, keep `./omni monitor` running in another terminal. More than three minutes without results makes the alert status uncertain. Three image retrieval failures with HTTP 502 or 504 trigger a video outage alert. A successful frame clears it.
- Two images from the same zone without a reliable match can trigger an unmatched-face alert. The latest alert per camera remains visible for up to 24 hours. Repeats within five minutes are grouped. An alert alone confirms neither identity nor passage. Alerts have no dedicated photos. Face archiving is configured separately.

### Live monitoring

Administrators can open **Monitoring** to play and analyze active RTSP cameras on the current page. The sidebar holds up to 30 face crops from analyzed frames, with Tehran time, camera name and match result. Names and scores are suggested matches. An unknown result means no valid match was found. A missing reference gallery means no enrolled photos are ready.

A repeat match for the same person and camera within ten seconds updates the previous image. For an unknown face during continuous presence, the first image stays in the list. The list remains in page memory until manually cleared or until you leave Monitoring. Pausing video, stopping recognition or changing camera pages preserves it. This view runs independently of the monitor command and records no attendance events.

### Face archive and monitoring layouts

Administrators can search **Face archive** by Gregorian date range in Tehran time, camera name or ID, person name or ID and match status. Select a crop to view the full frame and face box. Add an unmatched photo to a new person's form, verify the name and additional photos, then save.

When archiving is enabled, Monitoring stores full frames and face crops in PostgreSQL. Run `./omni monitor` to archive while the panel is closed. The monitor examines changing samples in configured zones. A full frame can include areas outside the selected zone. Each sample stores up to ten faces.

- Repeat matches for a known person on the same camera are grouped for 30 seconds. For unknown faces, the panel and monitor compare the latest embedding for the same camera and configuration revision at a minimum cosine similarity of 0.55. Each match renews a 60-second window. After 60 seconds without a match, the next sighting creates a new photo. Lighting, pose and long sampling gaps affect grouping. A repeated face may still appear in a full frame saved for someone else.
- Temporary embeddings reside in the unlogged `unknown_tracks` table. The API deletes expired rows every 30 seconds. Cleanup resumes after service downtime. Deleting the source frame also removes its associated row. `./omni backup` excludes this table's data. Upgrade the app and monitor together. The archive contains selected frames only.
- Retention defaults to seven days and can be set from 1 to 365 days. Cleanup runs on startup and every 15 minutes. Confirming a shorter retention period immediately removes expired data. Deleting a frame removes all faces in it. Clearing the sidebar or deleting a camera or person leaves archived images intact. Database backups include archived images.
- Choose 1, 4, 9 or 16 cameras per page. The layout adapts to screen size and `PREVIEW_LIMIT`. Use the expand button for full-screen video. Green and red boxes indicate matched and unmatched faces in the latest sample. Round-robin processing can lag behind movement. Use archived images for precise review.

### Managing large camera inventories

In **Cameras**, click search or press `/`. Search by name, ID, address, role or zone using Persian or Latin digits. Status tabs show filtered counts. Select a column heading to sort the list. Choose 10, 25, 50 or 100 rows per page.

The activation switch applies immediately. An active camera may still be unreachable. The play button starts a network preview for an active camera. Webcams require browser permission. Saving and adding another camera keeps the type, role and activation state while clearing the name, image, zones and address. List size is independent of preview capacity.

### Server performance tests

Run `./omni run`, stop the previous monitor and start `./omni monitor` in a separate terminal. For 30 shared connections, set `PREVIEW_LIMIT=30`. Start with fewer cameras and measure CPU usage, recognition quality and entry recording delay. Live playback still requires decoding.

SFace defaults to OpenCV. To compare performance on an Intel CPU, set `SFACE_BACKEND=openvino` in the local `.env` and rebuild. Startup compares a test input against OpenCV and fails model initialization on incompatible results. Restore `SFACE_BACKEND=opencv` to switch back.

To benchmark face detection with a trusted local YOLO5Face model, supply the ONNX file and an authorized sample directory containing JPG or PNG images. The model must accept 640×640 input and produce decoded `[1,N,16]` output with center coordinates, dimensions, score, ten facial landmark coordinates and class probability.

```bash
docker build --target encoder -t omnieye-benchmark .
docker run --rm --network none \
  -v "$PWD/bench-images:/samples:ro" \
  -v "$PWD/yolo5face.onnx:/model.onnx:ro" \
  omnieye-benchmark \
  python benchmark_faces.py /samples /model.onnx
```

The benchmark reports median and 95th-percentile latency, CPU time and average detection count. It excludes camera connection time and identity matching. Accuracy comparisons require labeled images and a review of incorrect detections.

### People detection and scene changes

**People & objects** operates independently of **Face recognition** in the live view. Blue boxes identify people and yellow boxes identify objects. The score beside a box is the model's confidence in the object class. Detecting a person requires no visible face and creates no attendance event by itself. The background monitor operates independently of live view switches.

The build downloads [NanoDet from OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/main/models/object_detection_nanodet) and verifies its SHA-256 checksum. On changed frames, the model processes the whole image at 416×416 regardless of attendance zones. It recognizes only its trained classes. Small or distant objects, low light and similar-looking items can cause errors.

- The first analysis of each camera revision establishes a baseline in `scene_state`. A confirmed change becomes the next baseline. Use **Reset scene reference** beside the camera name to start over while keeping history.
- Objects of the same class are paired by nearest center. A move of at least 0.065 in normalized coordinates, an addition or a removal requires another observation after at least two seconds. Unchanged frames reuse previous results. Significant occlusion by a person delays a change alert. Position estimates may miss swaps between identical objects.
- **Person detected** fires when one or more people first appear. It resets after five seconds with nobody in the frame. It cannot count individual entries.
- Only administrators see the **People detected** and **Object changes** alert filters. The panel displays the latest 200 alerts from the last 24 hours and refreshes every 30 seconds. Coordinates are percentages from the left and top of the image. Scene alerts store no face images or embeddings. Face archive settings apply separately.

### Resource and network monitoring

Open **Resources** as an administrator to view camera status and server metrics. Values refresh every five seconds. The graph shows logical connections to OmniEye. Physical switches and cable routes are outside its scope. Select **All nodes** to see every camera. Search by name or IP and filter by status or engine.

- **Active** and **Inactive** describe configuration. **Online** and **Offline** reflect the latest monitor checks. **Unverified** means the result is inconclusive or there has been no check within 45 seconds. Resolution refers to the latest processed frame. The device model appears only when available in stored metadata.
- CPU and RAM figures come from Linux `/proc` as visible to the application. Disk usage covers the application's root filesystem. Container memory is reported separately when cgroup v2 is available.
- With local Docker, `./omni run` reads host IPv4 addresses from network interfaces. For remote Docker or a specific address, set `OMNI_SERVER_IPS` in `.env` to one or more space-separated IP addresses. If the server address is unavailable, the panel host and runtime IP appear under separate labels.

### 3D building view

Administrators can create multiple maps with independent buildings in **Building view → Edit maps**. The initial map has four floors and a courtyard. Existing camera positions are preserved.

#### Design a site

1. Set **Floors in new buildings**, then select **+ Map** or **+ Building**. Adjust each building with **Position X** and **Position Y**.
2. Use **+ Floor** to add a level or **Duplicate** to create an independent copy. **Raise** and **Lower** move a floor together with its name and cameras. Each building can have one courtyard.
3. Choose **Rectangle**, **L**, **U** or **Garden** on the 24×14 grid, or start with **Empty**. Use **Brush** and **Rectangle** to draw floors, walls, glass, paths, stairs, desks, grass and trees. **Erase** removes the entire cell. Paint over a wall with **Floor** to keep the surface underneath.
4. Select **Preview site** to see the entire map in 3D. Alt-drag to rotate and Shift-drag to pan. Use **Undo** and **Redo** before **Save maps**. Move or unplace cameras before deleting the surface beneath them. After saving, select the desired map in **Building view**.

#### Place cameras and review sightings

1. Select a network camera from the list. For a camera already on the map, select **Move**.
2. Choose a floor or **Courtyard**. Click the highlighted surface and select **Save position** to store the location on the server. **Remove from map** removes only the marker.
3. Use **All levels** for the building overview or **Live video** to open the selected feed.

Run the latest `./omni monitor` to monitor all placed cameras simultaneously. **People detection** detects bodies and **Face recognition** provides names for enrolled people. A sighting locates someone within a camera's field of view. It cannot pinpoint their exact position in the room. This view works with face archiving disabled.

| Marker | Meaning |
|---|---|
| Green | Recent connection confirmed |
| Red | Connection lost |
| Gray | Camera disabled |
| Yellow | Active camera with no verified recent connection |

Monitor status becomes unverified after 45 seconds without a check. **Recently seen** shows the latest detection per camera within the last 15 seconds, using Tehran time. Temporary records contain IDs and counts. Expired records are cleared every 30 seconds. The map stores no images or embeddings. Camera settings independently control archiving and attendance reports.

### Configure engines per camera

Open **Cameras → Manage engines**. Each row represents a network camera. Filter the list by name or address. A column checkbox applies only to visible rows. **Save changes** commits all selected changes together. Individual camera settings offer the same controls under **Camera engines**.

| Engine | Function |
|---|---|
| Face recognition | Match enrolled people and associate them with desks |
| Attendance | Record attendance through the background monitor |
| Face archive | Save face images. Disabling it preserves existing images |
| People detection | Display person boxes and issue presence alerts |
| Object changes | Detect and report changes to objects |
| Desk occupancy | Track configured desks, anonymously when face recognition is off |

Turning off face recognition in the panel also disables attendance and face archiving. Enabling either turns face recognition on. People detection, object changes and desk occupancy share a model. Disabling all three skips that model.

Live view switches affect only the current view and cannot enable a feature disabled in camera settings. Active cameras remain available for preview with all engines off. Cameras without explicit engine settings retain their previous behavior. Local webcams are for browser testing only.

### Desk occupancy

Open **Cameras** and edit a network camera. Saved active cameras start live video automatically. For a new camera, verify the connection and select **Save camera and open live editor**. Choose **Attendance zones** or **Desk areas**, drag directly on the live image and select **Save camera**.

For desk monitoring, give each seat a unique name and draw a box around the seated person's upper body. Keep empty desktops and walkways outside the box. Each camera supports up to 128 desk areas independently of attendance zones. Renaming a desk preserves its ID and history. Removing an area takes it out of the report.

#### How occupancy is measured

- Keep `./omni monitor` running for continuous monitoring while the panel is closed. **People & objects** in **Live monitoring** also records samples for displayed cameras. Unchanged frames can reuse the previous detection.
- The system checks the horizontal midpoint of the person box at 32% of its height from the top. If the body is not assigned to a desk, a detected face center inside a desk area can also establish occupancy. Enable both **Face recognition** and **People & objects** in the live view for this fallback.
- Where areas overlap, a detection is assigned only to the nearest center. A status change must persist for at least three seconds. Gaps over 30 seconds count as unobserved time.

#### Read the report

**Desk occupancy** shows occupied, empty and unobserved time for the selected date and hours in Tehran. **Live now** is independent of the report date. Occupancy percentage is occupied time divided by total observed time (occupied plus empty). Confirmed visits also store the person's ID. Desk reporting stores no additional photos or embeddings. Intervals whose last observation is older than 30 days are removed.

Select a name under **People by desk**. Each row represents one person, desk and camera. **Timeline** shows recognized visits and confirmed vacancies. The live view displays the most recently confirmed name for up to 30 seconds after the last match.

- **At desk** sums intervals between repeated matches of the same person at the same desk. Confirmation requires at least two observations 3–30 seconds apart. A longer gap, a different person or a confirmed vacancy closes the interval. Unidentified people contribute only to overall desk occupancy.
- **Away (empty)** counts only confirmed vacancies after the person's first visit within the selected range. It can include empty time after the last visit through the end of the range. Select the actual shift hours to estimate time away during a shift. Losing sight of someone alone cannot establish their departure time.

Desk occupancy estimates whether someone is in the seat area. It cannot establish whether they are seated or working. Standing nearby, occlusion and detection errors can affect results. Check each area in live video with both an empty chair and a seated person before using the report.
