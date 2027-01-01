# Setup

[← Back to the start](../README.md)

Only step 1 is required. Add the others when you want them.

| Part | What for | Needed? |
|---|---|---|
| [Claude Code](https://code.claude.com/docs), signed in | Writes, checks and runs the project | Yes |
| [Node.js](https://nodejs.org) 22.18 or newer | Runs Flow Studio | Yes |
| Google Chrome | Opens Google Flow | Yes |
| A Google account with Flow | Makes images, voices and clips | Yes. Free accounts get 50 credits a day |
| [VN Video Editor](https://www.vlognow.me) 1.8 or newer | The final edit. The free version is enough | For the edit |
| Telegram | Approvals on your phone | If you want it |
| Google Flow Music, or any music file | Your own soundtrack | If you want it |

## 1. Flow Studio

```bash
git clone https://github.com/ykataria/flow-studio.git
cd flow-studio
npm install
npm run login
```

`npm run login` opens a Chrome window with its own profile. Sign in, check that Flow loads, then **quit that window completely** (Cmd+Q on a Mac).

Now start Claude in the same folder:

```bash
claude
```

Approve the `flow-studio` server when Claude asks. `/mcp` shows whether it is connected. Then say **"Start a new video project."**

> [!TIP]
> Use a Google account you do not depend on. [Why](safety.md#flow-may-block-you).

## 2. Your phone (3 minutes)

1. In Telegram, open **@BotFather**, send `/newbot`, and choose a name and a username ending in `bot`. Copy the token. Treat it like a password.
2. In your own terminal, in this folder, run `npm run telegram` and paste the token. Do not paste it into a chat with Claude.
3. The terminal shows a link and a 6-digit code. Open the link on your phone, press Start, and send the code.

From then on, start Claude with `npm run phone` and say **"Use my phone."** More in the [phone guide](phone.md).

## 3. A session every day (Mac)

```bash
npm run schedule -- 20:00
```

Set up the phone first, because this session asks everything there. It runs unseen; add `window` after the time to watch it and type in it. [How it behaves](phone.md#a-session-every-day).

## 4. VN Video Editor

1. Install VN and open it.
2. In VN's settings, open **MCP Server** and turn it on.
3. Choose **Claude Code**, copy the prompt VN gives you, and send it to Claude.
4. Restart Claude in this folder. `/mcp` should now list VN as well.

VN has to be open while Claude edits. [What Claude can do in VN](editing.md).

Without VN, Claude still gives you the clips in order, the texts and a caption file for any editor.

## 5. Your channel logo

Nothing to prepare. Before the first edit, Claude asks for your logo and then uses it in every project. Send the **largest version you have**, best with a transparent background. From the phone, send it as a *file*, not as a photo.
