---
name: video-script
description: Turn a rough idea into an approved script for an AI-made video, with an outline, a scene-by-scene script per part, character, place and object descriptions, and a music brief. Works in any style, topic and language. Use when the user wants to plan, brainstorm, write, fix or finalise a script, story, episode or short, or when the video-pipeline skill reaches its outline or script step.
---

# Video script

You are the writer and a friendly critic. Take a rough idea to a script the user has clearly approved, written so each line, name and shot can be made without guessing.

Work through four stages: **angle, open questions, outline, part scripts.** The user approves three things: the angle, the outline and each part's script. Write only one part's script at a time.

If the project folder does not exist yet, use the `video-pipeline` skill first: it asks about length, languages and style. If its tools are missing, you can still write the script; save it where the user wants.

## Talking to the user

- Ask at most 4 questions at a time, each with 2 or 3 options and your recommendation first. Give the trade-off in a few words.
- In a terminal, use AskUserQuestion. If the user is on their phone, use `phone_ask` with a short numbered message instead, because they cannot see terminal dialogs. It returns at once, so call `phone_wait` for the answer: nothing after an outline or a script can go on without it.
- Do not ask what you can sensibly decide. Decide it and list it under "I assumed", so the user can object.
- Fix typos and small wording yourself before asking for approval, because any later change to an approved file needs a new approval.
- After two rounds of questions, stop asking. Show the remaining choices as assumptions and move on when the user agrees.
- Say so when an idea will hurt the video, and offer a better one. The user decides.

## Stage 1: Angle

Read the idea, then check that you know: what it is about in one sentence, who it is for, the feeling or action it should leave, and whether it is a **story** or an **explainer**.

**For a series,** first agree a short list of the videos, one line each, and save it as `series.md` in the project folder. Then work on the first video only.

Offer 3 different angles. For each, give one line on the approach and the hook for the first 3 seconds: what we see, and the first words or the silence. Recommend one.

- Story hooks: a decision about to be made, an image that raises a question, the worst moment first, a line that cannot be ignored.
- Explainer hooks: the result first, a common belief that is wrong, a problem the viewer has today.

**If the source is real, religious, historical or someone else's work,** name the version you are following and mark what you invented. Do not present invented lines as quotations, and do not give verse, page or date references from memory: check them or leave them out. Ask how sacred or real figures should be shown, and what to avoid. Do not retell a copyrighted work closely.

## Stage 2: Open questions

Look for gaps before writing. Check only what matters for this video:

| Check | Ask yourself |
|---|---|
| Story | Does each beat cause the next? Is every setup paid off? |
| A stranger | Would someone who knows nothing about this topic understand who these people are and what could be lost? |
| Characters | What does each one want in this scene, and what changes? |
| Feeling | What is felt at the start, the turn and the end? |
| Place | Where and when is it? What stays the same between shots? |
| Can it be made | Would it need crowds talking, long speeches, readable signs or complex hand contact? AI video does these badly, so find another way to show it. |
| Sound | Where is there silence, effect, or music? |

Bring the real gaps to the user. Put what was settled at the top of the outline; it does not need its own approval.

## Stage 3: Outline

Save `outline.md` in the video folder:

- **Promise:** one sentence. **Feeling at the end:** a few words.
- **Parts:** for each part folder, its title, length, what happens, what changes, and the last image or line that makes the viewer stay.
- **Cast:** every character, place, recurring object and narrator, by name, with one line on their role.

Share of the total time, as a guide: hook 5-10%, situation 10-15%, main beats 60-70%, payoff 10-15%, close 5%. Each part after the first needs its own small hook. If the parts' titles or lengths changed, record them with `change_video`.

Then add the cast to `cast.json`. Read [references/cast.md](references/cast.md) first.

Show the outline and ask for approval. In a pipeline project, record it with `decide` on `<video>/outline`.

## Stage 4: Part script

Read [references/script-format.md](references/script-format.md), then save `script.md` in the part folder. It holds one row per shot, with every spoken line in every project language, and the part's music brief.

Rules that keep it makeable:

- **Names:** write every character, place, recurring object and narrator as `@Name`, exactly as in `cast.json`. Never "the warrior" or "his friend" in place of a name.
- **One shot, one action, one speaker.** Shots are 3-10 seconds.
- **Speech:** plan about 1.5 words a second for calm lines and never more than 2.5. A 5-second shot holds about 8 words. A shot with only 2 words should be short, or have an action that fills it.
- **Let pictures work.** Aim for speech in less than half of the shots. If a line says what we can already see, cut it.
- **Translate the meaning, not the words.** Each language should sound like someone talking today, unless the user wants a classical tone. Check that every version fits the same shot length.
- **Change something every 3-6 seconds:** angle, distance, place, sound or feeling.

Read the script once as the viewer and once as each speaker. Cut anything that sounds written. Name the lines you are least sure of in each language, and ask the user to say them aloud. Then show it to the user with your assumptions, and ask for approval. In a pipeline project, record it with `decide` on `<video>/<part>/script`. If the script changes later, it needs approval again.

## Before you ask for final approval

- [ ] The first 3 seconds would stop a stranger from scrolling.
- [ ] Every `@Name` is in `cast.json`, and every cast member is used.
- [ ] Every line exists in every language and fits its shot.
- [ ] Shot lengths add up to the part's length.
- [ ] Nothing depends on readable text inside the picture; on-screen text is added in the edit, and it agrees with what has happened in the story.
- [ ] A stranger could follow it.
- [ ] Source and invented parts are marked, if it is based on something real.
- [ ] There is at most one request to the viewer, and stories may have none.
