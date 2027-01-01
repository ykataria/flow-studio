# On your phone

[← Back to the start](../README.md)

Your own private Telegram bot sends you pictures, voices and clips. You answer with a button or a message. It runs inside Flow Studio on your computer: there is no extra service, and nothing is added to your Claude account.

<p align="center"><img src="images/phone.jpg" alt="Continue a session, choose a look, approve a clip" width="90%"></p>

**Not set up yet?** It takes about 3 minutes: [Setup, step 2](setup.md#2-your-phone-3-minutes).

## Start

```bash
npm run phone
```

Then say **"Use my phone."** This command keeps a Mac awake and lets a question wait for hours.

- **Custom `CLAUDE_CONFIG_DIR`?** Put it in front: `CLAUDE_CONFIG_DIR=... npm run phone`.
- **Windows or Linux:** set `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=0` and `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT=0`, start `claude`, and keep the computer awake yourself.
- **Before you leave,** let Claude use the `flow-studio` tools without asking, because its own permission questions still appear on the computer.

## What you can do from the phone

| You can | Only at the computer |
|---|---|
| Choose looks, voices and images | Start a session by hand |
| Approve scripts, shot lists, clips and edits | Edit in VN |
| Type what you want changed | Sign in to Google |
| Undo an approval | Continue after Flow blocked you |
| Send your channel logo | Change the daily credit limit |
| Agree to one clip above the daily limit | Turn choosing without an answer on, or change its time |
| Continue, or stop for today | Change who the bot listens to |

## Good to know

- **Only you.** Only the chat that sent the 6-digit code is listened to.
- **One tap is enough.** While a video session is open, it listens all the time. Your tap gets its ✓ within a second or two, even when Claude is busy, and a typed message gets a short "Got it". Claude acts on it after the step it is on, which can take a few minutes. Nothing is lost if the session closes first: the next one gets it.
- **Any order.** Several questions can be open at once. Claude goes on with whatever does not depend on them. If the session has ended, answer within 24 hours and the next session picks it up.
- **No answer?** After 30 minutes Claude goes on with the option marked ⭐ and tells you. This is for free work only. Clips, edits and anything about credits always wait for you, and you confirm the choices before credits are spent on them. To change it: `npm run auto-choose -- off`, `-- on`, or `-- 45` for 45 minutes.
- **Wrong button?** Every approval has an **Undo** button. It works at once and cancels what is based on that choice and has not started yet. If no session is open, Telegram keeps your tap for 24 hours. After that, tell Claude which choice to undo.
- **What is sent.** Only pictures, clips, sounds and scripts from `projects/`, up to 50 MB each. Telegram stores them, and bot chats are not end-to-end encrypted.

## A session every day

On a Mac, a session can start by itself at a fixed time.

```bash
npm run schedule -- 20:00          # turn it on, or change the time (24-hour clock)
npm run schedule -- 20:00 window   # run it in a window you can watch
npm run schedule -- 20:00 hidden   # run it unseen again (the default)
npm run schedule                   # show the time and the last sessions
npm run schedule -- off            # turn it off
```

If you use a custom `CLAUDE_CONFIG_DIR`, put it in front of the first command. It is remembered.

- **It asks first.** It tells you what comes next and what it costs, and does nothing until you press Continue. Without an answer it closes after 2 hours. No session lasts longer than 4 hours.
- **Hidden or in a window.** Hidden, you see it only on your phone. In a window, Terminal opens at that time and shows everything. The questions still go to your phone, but you can take over at the computer: press Esc and type. The window stays open until you close it or the 4 hours are over. Start `claude` in this folder once before and say that you trust it, or the window waits at that question.
- **It is limited, in both ways.** It can only use Flow Studio's tools and change files in `projects/`. It cannot run commands, sign in, clear a block or edit in VN. It tells you when one of these is needed. Then close it and start `claude` yourself.
- **The computer must be on and awake.** If it wakes up within 2 hours of the planned time, the session starts then. Later than that, it is skipped and your phone tells you.
- **One session at a time.** If you left one open, the daily one is skipped and your phone tells you.
- It uses your normal Claude plan. The last sessions are listed in `logs/daily.log`.

On Linux, let cron run `npm run daily` in this folder. Nobody has tried this yet.
