# Reference

[← Back to the start](../README.md)

## Commands

| Command | What it does |
|---|---|
| `npm run login` | Opens Chrome so you can sign in to Flow |
| `claude` | Starts a session at the computer |
| `npm run phone` | Starts a session that can wait for your phone, and keeps a Mac awake |
| `npm run telegram` | Connects your private Telegram bot |
| `npm run schedule -- 20:00` | Starts a session every day at that time (Mac), unseen. Add `window` to run it in a Terminal window, `hidden` to go back. `-- off` stops it; without a time it shows the last sessions |
| `npm run auto-choose -- 45` | Minutes before Claude goes on with its ⭐ recommendation. Also `-- on` and `-- off` |
| `npm test`, `npm run typecheck` | Checks for developers. No browser and no credits |

## Settings

Put them in front of the command, for example `PAUSE_SECONDS=60-300 claude`.

| Setting | Default | Meaning |
|---|---|---|
| `DAILY_CREDIT_LIMIT` | `50` | Above this many credits a day, it asks for each clip |
| `PAUSE_SECONDS` | `30-180` | Random break between one image or clip and the next |
| `CLAUDE_CONFIG_DIR` | Claude's own | Another Claude account folder. The daily session remembers it |

## Things to say to Claude

- "Start a new video project." / "Continue my project."
- "What is waiting for me?"
- "Make her coat red and try again."
- "Undo the voice I chose."
- "Use my phone, I'm leaving."
- "Stop here for today."
- "Edit part 1 in VN."

## The tools

Claude uses these by itself. You never have to call them.

| Group | Tools |
|---|---|
| Plan | `project_status` `start_project` `add_video` `change_video` `check_part` `pause_project` |
| Decide | `decide` (approve, choose, redo, undo) |
| Cast | `suggest_voices` `audition_voices` `create_character` |
| Make | `connect_flow_project` `make_images` `make_clip` `upload_image` `upscale_clip` `test_image` `test_clip` |
| Edit | `edit_kit` `set_logo` |
| Jobs | `get_job` `list_jobs` `resume_job` `cancel_job` `abandon_job` |
| Account | `flow_status` `flow_login` `clear_block` |
| Phone | `phone_ask` `phone_send` `phone_wait` `stop_auto_choose` |

**Speech languages:** Hindi, English, Marathi, Tamil, Telugu, Bengali, Gujarati, Kannada, Malayalam, Punjabi, Urdu, Spanish, French, German, Portuguese, Italian, Japanese, Korean, Mandarin Chinese, Arabic, Indonesian, Russian. Up to 4 in one project.

## The code

```
.claude/skills/video-script/     how Claude writes scripts
.claude/skills/video-pipeline/   how Claude runs a project, plus shots, editing and an example
.mcp.json                        tells Claude Code to start the server
src/
  server.ts     the tools                    studio.ts     projects, checks, approvals
  runner.ts     jobs, breaks, credit rules   store.ts      saved records
  flow.ts       every button in Flow         browser.ts    starts Chrome
  phone.ts      the Telegram bot             inbox.ts      open questions on the phone
  schedule.ts   the daily session            voices.ts     Flow's 28 voices
  config.ts  login.ts  telegram.ts  auto.ts
test/                            no browser needed
docs/                            these guides
```

- **Flow changed its website?** Every screen control is in `src/flow.ts`. Fix it there.
- **Call the server by hand:** `node test/call.ts '[["project_status",{}]]'`
- TypeScript runs directly in Node, so there is no build step.
