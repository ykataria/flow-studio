# Safety, limits and credits

[← Back to the start](../README.md)

## Flow may block you

Flow Studio works Google Flow's website for you, in a Chrome window you can see. Google does not offer this as an official way to use Flow, and it can pause or limit an account that looks unusual.

This is what it looks like. It happened to us on a day with 19 images in a row and no breaks:

<p align="center"><img src="images/flow-block.jpg" alt="Flow shows: Failed. We noticed some unusual activity. You have not been charged for this generation." width="85%"></p>

**What Flow Studio does about it**

- **It takes its time.** A random break of 30 seconds to 3 minutes between one image or clip and the next keeps the load low. The 24 images and clips we made after adding it went through without the message. This is not a guarantee.
- **It stops.** When Flow shows this message, every job stops and nothing is tried again.
- **It does not try to get past a check.** Google's terms do not allow that, and Flow Studio is not built for it.

**What you should do**

1. Open Flow yourself in a normal window and see whether it works. If Flow asks you something, answer it there.
2. Wait. The next day is a good choice.
3. When Flow works again, tell Claude: "I checked Flow, clear the block."
4. If it comes back, make the breaks longer: `PAUSE_SECONDS=120-600 claude`.

**Before you start**

- Use a Google account you can live without.
- Read [Google's Terms of Service](https://policies.google.com/terms) and the [rules for generative AI](https://policies.google.com/terms/generative-ai/use-policy). You are responsible for how you use this.

## Credits

- Accounts without a paid Google AI plan get [50 credits a day](https://support.google.com/flow/answer/16526234?hl=en). They do not add up from day to day.
- Google's pages do not fully agree on which models the free credits cover, and it can differ by country. Flow shows you what your account can use. At busy hours, free accounts may have to wait for video.
- Flow Studio asks before it goes above 50 credits in a day. Change the amount with `DAILY_CREDIT_LIMIT=100 claude`.

## Say that it is AI

- Everything made in Flow carries Google's invisible [SynthID](https://support.google.com/flow/answer/16353333?hl=en) mark. A logo or a crop does not remove it, and you should not try to.
- Flow can also add a visible mark. In most countries you can switch it in Flow, in the menu under your profile picture. In India, South Korea and Vietnam it is always on, except on Google's largest plan.
- Do not claim that a video was made without AI. Use the "AI-generated" label where a platform or the law asks for it.

## Your data

- Your Google login and the Telegram token are in `~/.flow-studio`, not in this folder.
- `projects/`, `data/`, `logs/` and `downloads/` are ignored by git, and so are pictures, sound and video outside `docs/images/`.
- What you approve on the phone is stored by Telegram. Bot chats are not end-to-end encrypted.
- On a Mac, the Flow window stays behind your other windows. While it is open, other programs on your computer could control it through Chrome's local debugging port.

## Known limits

- **Tested on a Mac only.** Windows and Linux are supported in the code, but nobody has tried them yet.
- **Flow's website changes.** When a button moves, a step can fail until `src/flow.ts` is updated. Flow has to be set to English.
- **Saved voices and start/end images do not work together** in Flow. That is why talking shots use saved characters instead.
- **Flow's upscaler is harsh** and damages faces on 360p clips. Make final clips at 720p.
- **AI video is weak at** crowds talking, readable writing, complex hands and long fights. Claude plans around them.

## Not official

Flow Studio is a personal project. It has no connection to Google, Anthropic, Telegram or VN, and their names belong to them. It comes without any warranty.
