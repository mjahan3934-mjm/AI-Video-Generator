# Reelmaker: AI Video Generator

A web app that takes a text prompt and produces a video you can preview and download.

**Note:** the default demo mode creates an animated title video in the browser. It does not use an AI model. Real AI video needs a backend connected to a video provider.

## Files

| File | Purpose |
|---|---|
| `index.html` | Prompt form, video player and progress steps |
| `style.css` | Layout and styling |
| `script.js` | Generation workflow, state machine, player controls and export |

## Run it

1. Put all three files in one folder.
2. Open `index.html` in a current Chrome, Edge or Firefox.
3. Enter a prompt (at least 5 characters), choose a style, length and shape.
4. Click **Generate video** and keep the tab visible while it renders.
5. Play the result or click **Download video**.

## Features

- Style presets: Cinematic, Neon city, Watercolor, Retro VHS
- Lengths of 4, 6 or 8 seconds in 16:9, 9:16 or 1:1
- Progress indicator and cancel button
- Custom player with seek, speed, volume, loop and fullscreen
- WebM or MP4 download

## Generation states

`idle → validating → queued → rendering → finalizing → ready`

Any busy state can also move to `error` or `cancelled`. You can start again from `ready`, `error` or `cancelled`.

## Keyboard shortcuts

These work when the video player has focus.

| Key | Action |
|---|---|
| Space or K | Play or pause |
| Left / Right arrow | Skip 2 seconds |
| M | Mute |
| F | Fullscreen |

## Connect an AI video service

Set `mode: "api"` in `CONFIG` at the top of `script.js`. Your backend must provide:

| Request | Body or response |
|---|---|
| `POST /api/generate` | Receives `prompt`, `style`, `stylePrompt`, `duration`, `aspect`; returns `{ jobId }` |
| `GET /api/jobs/:jobId` | Returns `{ status, progress, videoUrl, error }` |
| `DELETE /api/jobs/:jobId` | Cancels the job |

`status` is `queued`, `processing`, `succeeded` or `failed`. `progress` runs from 0 to 100.

Keep the provider's API key on the server, never in the front-end files.

## Limitations

- Demo videos have no sound.
- No history: refreshing the page clears the video.
