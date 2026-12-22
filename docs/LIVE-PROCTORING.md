# Live video + audio proctoring

Students switch on their camera and microphone before a proctored exam; faculty
watch the whole class live and can review recordings afterwards. It is **off
until configured**, and exams that don't enable it behave exactly as before.

## How it fits together

```
 Student browser ──camera+mic──►  LiveKit media server  ──video only, 24 at a time──► Faculty browser
        │                              │        │
        │ join / confirm               │        └─ records every track ──► private S3 / R2 bucket
        ▼                              │ webhooks (signed)
   This app (Vercel) ◄─────────────────┘
   tokens · rules · records (Postgres) · signed playback links · retention
```

* **This app never carries video.** Serverless functions can't hold live
  connections, so a LiveKit server relays the media. The app only decides who may
  join, hands out short-lived tokens, and keeps the records.
* **Recording is server-side.** It is attached to the room when it is created, so a
  student cannot switch it off from their browser.
* **The exam won't start on the browser's word.** `/confirm` asks LiveKit whether
  the student's camera *and* microphone are really publishing. Only then do the
  quiz `/start` and the timed-assignment `start-timer` / `exam-session` routes
  proceed.

## Set-up (one time)

1. **LiveKit.** Create a project at <https://cloud.livekit.io> (pick the region
   nearest your students) or self-host. Copy the URL (`wss://…`), API key and
   secret into `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
2. **Webhook.** In the LiveKit dashboard add a webhook to
   `https://<your-site>/api/proctor/webhook` (signed with the same API key).
3. **Bucket.** Create a **private** S3-compatible bucket (AWS S3, or Cloudflare R2
   which has no egress fees). Create an access key allowed to read, write and
   delete in it. Fill in the `PROCTOR_S3_*` variables (see `.env.example`).
   Never make the bucket public: footage is only ever opened through 5-minute
   signed links issued by the app.
4. **Retention sweep.** Set `CRON_SECRET` to a long random string. `vercel.json`
   already schedules `/api/proctor/cron/purge` daily; it deletes footage past its
   retention date. (As a second safeguard you can also add an S3/R2 lifecycle rule
   that expires the `proctoring/` prefix after your maximum retention.)
5. Redeploy. The database tables are created automatically on boot.

## Using it

* **Faculty:** open a quiz's results page, or a *timed* assignment's status page,
  and follow **Live proctoring and recordings**. Choose whether to record and for
  how many days, then turn it on. Students must connect before they can begin.
* **Watching:** the page shows the class 24 students to a page. Video is fetched
  only for tiles on screen; click a tile for a larger view with audio, a timeline
  of events and the recordings.
* **Ending:** *End proctoring* disconnects everyone and cannot be undone;
  recordings are kept until their retention date.

## Capacity (design limit: 200 students per exam)

| | 200 students |
|---|---|
| Student → media server | ≈ 280 kbps each (320×240 @ 10 fps ≈ 250 kbps video, ≈ 24 kbps audio) → ≈ 56 Mbps total |
| Faculty browser | ≈ 6 Mbps for a page of 24 tiles; audio only for the one student opened |
| Recording | ≈ 130 MB per student-hour → ≈ 26 GB for a one-hour exam |

The cap is enforced by the app under a row lock, so two students cannot take the
last seat. LiveKit's own room limit is set slightly higher as a backstop.

## What is recorded, and who can see it

* Per student: consent (time and wording version), connect/disconnect times, IP
  and browser, every camera/mic/network event, and the recordings.
* Access to footage: the instructor of that class and administrators only. Every
  live watch session and every recording link issued is written to the activity
  log (`proctor.watch_started`, `proctor.recording_viewed`).
* Records are evidence: deleting a class or an account keeps its proctoring
  records (names are copied in) until retention removes the footage.
* Classmates in the same room see only a generic "Student" label for each other,
  and receive no media from anyone. Faculty are hidden from the room.
* **Check with your institution before use**: recording students has legal and
  policy requirements (consent wording, retention, who may view). The consent text
  lives in `consentText()` in `server/src/proctoring/service.js`; bump
  `consentVersion` in `server/src/config.js` when it changes.

## If something goes wrong during an exam

| Problem | What happens / what to do |
|---|---|
| Student's camera is blocked or unplugged | The exam won't start; the student sees how to fix it. Mid-exam it is flagged and the browser keeps trying to restart it. |
| Student's internet drops | Logged as a disconnect; the browser reconnects automatically and the exam carries on. |
| LiveKit is unreachable | Students get a "try again" message and can't start. If it lasts, open the proctoring page and **turn proctoring off for the exam** (set enabled = off) so students can proceed unproctored. |
| A recording fails | The student is flagged `recording_failed` and the monitor shows "recordings running" below the expected number. |
| Faculty page shows "?" for recordings running | LiveKit's recording service couldn't be queried; check it in the LiveKit dashboard. |

## Not included (yet)

* **Automatic face / multiple-face detection.** The event types (`no_face`,
  `multiple_faces`) and the monitor flags exist, but nothing detects them yet.
  Adding it means running a face model in the student's browser (e.g. MediaPipe)
  and calling `report('no_face')` from `useProctoring`. Treat any such signal as a
  flag for a person to review, never an automatic penalty.
* **Screen sharing / screen recording.** Camera and microphone only.
* **Merged audio+video files.** Each recording is a separate video file and audio
  file; the review page plays them one at a time.
* **Reopening a closed room.**
