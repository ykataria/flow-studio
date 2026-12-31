<p align="center"><img src="docs/images/banner.jpg" alt="Flow Studio: 50 free credits a day. Stop letting them expire." width="100%"></p>

<h3 align="center">You had 50 free video credits today. Did you use them?</h3>

<p align="center">
  Flow Studio turns them into real videos. It writes, draws, films and edits.<br>
  <b>You just tap “Approve” on your phone.</b>
</p>

<p align="center">
  <a href="#start-in-5-minutes"><b>Start in 5 minutes</b></a> &nbsp;·&nbsp;
  <a href="#what-you-get">What you get</a> &nbsp;·&nbsp;
  <a href="#the-honest-part">The honest part</a> &nbsp;·&nbsp;
  <a href="#guides">Guides</a>
</p>

---

## One sentence in. This comes out.

<table>
<tr>
<td width="290" align="center"><img src="docs/images/sample.gif" alt="Moments from a finished video" width="260"></td>
<td>

**A real result, not a mock-up.**

🎬 &nbsp;43 seconds, 9 clips and 1 still<br>
🌍 &nbsp;Two full versions: Hindi and English<br>
🎭 &nbsp;Same faces and voices in every shot<br>
🎵 &nbsp;Music, titles, logo and captions included<br>
💳 &nbsp;**144 credits.** That is about three days of 50

Script, cast, voices, clips and edit: Flow Studio.<br>
Music: Google Flow Music, from a prompt Claude wrote.<br>
Every decision: a human.

</td>
</tr>
</table>

<p align="center"><img src="docs/images/steps.jpg" alt="Idea, script, cast, images, clips, final edit" width="100%"></p>

## Direct your film from the bus

Your computer works at home. Your phone buzzes. You tap **2**, and it moves on to the next scene.

<p align="center"><img src="docs/images/phone.jpg" alt="Three Telegram chats: the daily session asks to continue, a choice between two looks, and a clip to approve" width="100%"></p>

- **It starts by itself** every day at a time you choose (on a Mac), and does nothing until you press Continue.
- **No answer for 30 minutes?** It goes on with its ⭐ favourite, but only for free work. **Credits always wait for you.**
- **Wrong button?** Press Undo.

> The one condition: your computer has to be on and awake. You only go back to it to sign in, to start the final edit, or if Flow ever blocks you.

## Why your credits go to waste

Google gives every Flow account without a paid plan [**50 free credits a day**](https://support.google.com/flow/answer/16526234?hl=en). What you don't use does not carry over.

But one good shot needs a script, a character who looks the same twice, a prompt, a check and a download. Then all of it again for the next shot. So most days, nothing happens.

**That boring part is what Flow Studio does for you.** Here is what a day of credits can buy:

| 50 credits | You get |
|---|---|
| 🏃 Action clips | About **5 clips** of 8 seconds |
| 🗣️ Talking clips with lip-sync | About **16 seconds** |
| 🖼️ Images | Normally **free** |

<sub>720p prices as seen in Flow in December 2026. Which models the free credits cover can differ by account and country. Flow Studio reads the real price before every clip.</sub>

## What you get

| Your new crew | What it does |
|---|---|
| ✍️ **A scriptwriter** | Three angles, an outline, then every shot and every line |
| 🎭 **A cast that stays the same** | Each character keeps one look, one personality and one of 28 voices |
| 🌍 **22 languages** | Up to 4 per project, each with its own spoken lines |
| 🖼️ **Free choices first** | You pick the pictures before any credit is spent |
| 🎬 **A camera crew** | Clips made one by one in your own Flow account |
| ✂️ **An editor** | Cuts, music, titles, animated logo, captions, full HD |
| 🛟 **A careful accountant** | Reads the price first, asks above your daily limit, never pays twice after a crash |
| 🧠 **A good memory** | Come back in a week and say "continue" |

## Yes, it edits too

Claude builds the whole timeline in the free [VN Video Editor](https://www.vlognow.me): cuts, music that goes down when someone speaks, titles, and your logo in every shot. You can still change anything by hand.

<p align="center"><img src="docs/images/vn.jpg" alt="The finished timeline in VN Video Editor" width="100%"></p>

## Start in 5 minutes

**You need** [Claude Code](https://code.claude.com/docs), [Node.js](https://nodejs.org) 22.18 or newer, Google Chrome, and a Google account with Flow.

**1. Get it**

```bash
git clone https://github.com/ykataria/flow-studio.git
cd flow-studio
npm install
```

**2. Sign in to Flow,** then quit that window completely

```bash
npm run login
```

**3. Start Claude** and approve the `flow-studio` server

```bash
claude
```

**4. Say it**

> **Start a new video project.**

That's all. Tomorrow, say **"Continue my project."**

**Add these when you want them:** [your phone](docs/setup.md#2-your-phone-3-minutes) (3 minutes) · [a session every day](docs/setup.md#3-a-session-every-day-mac) (one command) · [editing in VN](docs/setup.md#4-vn-video-editor)

## The honest part

> [!WARNING]
> **Google Flow may block you for a while.** Flow Studio works Flow's website for you, and Google can pause or limit an account that looks unusual. It happened to us once, on a day with 19 images in a row and no breaks.

- 🐢 **So it is slow on purpose.** It takes a random break of 30 seconds to 3 minutes between one image or clip and the next. The 24 we made after adding this went through without the message. A good sign, **not a guarantee**.
- 🛑 **If Flow objects, everything stops** until you have looked at Flow yourself. It never tries to get past a check, and you shouldn't either.
- 👤 **Use a Google account you can live without,** and read [Google's terms](https://policies.google.com/terms). You are responsible for how you use it.
- 🤖 **These are AI videos.** Google's invisible SynthID mark stays in them. Label them as AI where the platform or the law asks for it.
- 🔗 **Not official.** No connection to Google, Anthropic, Telegram or VN.

See the real message, and what to do about it: [Safety, limits and credits](docs/safety.md).

## How it works

```mermaid
flowchart LR
  You([You]) <-->|computer| C[Claude Code]
  You <-->|phone| S
  C <--> S[Flow Studio]
  S --> F[Google Flow]
  F --> P[(Your files)]
  P --> V[VN Video Editor]
  C --> V
  V --> Done([Finished video])
```

Claude does the work and you make the decisions. Flow Studio is a small server on your own computer that holds the rules: what is approved, what may be spent, and what comes next.

<details>
<summary><b>See it typing a prompt into Google Flow</b></summary>
<br>
<p align="center"><img src="docs/images/flow-prompt.jpg" alt="Flow Studio has written a prompt into Google Flow" width="90%"></p>
</details>

## Guides

| Guide | What's inside |
|---|---|
| 🚀 [Setup](docs/setup.md) | Everything to install, step by step |
| 📱 [Phone](docs/phone.md) | Telegram, approvals, the daily session |
| ✂️ [Editing in VN](docs/editing.md) | Music, titles, logo, captions, export |
| 🧠 [How it works](docs/how-it-works.md) | The steps, the folders, the rules that protect you |
| 🛡️ [Safety, limits and credits](docs/safety.md) | Blocks, prices, privacy, known limits |
| 🔧 [Reference](docs/reference.md) | Commands, settings, tools, the code |

<p align="center"><sub>Tested on a Mac. Windows and Linux are supported in the code, but nobody has tried them yet.</sub></p>
<p align="center"><b>Tomorrow you get 50 more. What will you make?</b></p>
