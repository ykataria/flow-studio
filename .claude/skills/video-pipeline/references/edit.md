# Editing a part with VN

VN Video Editor (Mac) can be driven through its own MCP server. Use this when `mcp__VN__*` tools are in the session. If they are not, give the user the list from `edit_kit` and help with the editor they use.

VN explains itself: read `get_guide` with topic `editing` before the first edit, and `mcp` for its rules. This page covers only what is special here.

1. **Get the material.** Call `edit_kit` for each language. It returns every shot in order with its file, start and length, the on-screen text, the channel logo, and an `.srt` with the exact script lines. If `logo` says `not_set`, ask for it now, see [below](#the-channel-logo).
2. **Agree the plan** in a few lines: music, transitions, title, on-screen text, the ending, and captions. Recommend hard cuts and one music track, low under speech. Use what the user has settled in earlier edits, and ask only what is still open:
   - **Captions:** only in a file to upload with the video (recommended), or on the picture.
   - **Ending:** a short line over the last picture, blurred and darkened (recommended), a title card, or a plain cut. If it is a quotation, look up the exact wording and its source first, and let the user approve it.
   - **Music:** see [below](#music).
3. **Give VN the files.** It reads only Movies, Pictures and its own inbox. Copy the files into a subfolder of the inbox from `get_workspace` (`cp -c` on the same disk), and tell the user where they are.
4. **Build one project per part,** in the main language, named `<project> <video> <part> <language>`:
   - `create_project` with the shots in order and the project's shape. Trim each clip to its planned `seconds`.
   - Stills: `set_clip_zoom` or keyframes for the movement in the shot list.
   - Captions on the picture: `import_srt`. Do not generate captions from speech; the script has the exact words. If a caption is early or late, move that one. If they are only for uploading, correct the times in a copy of the `.srt` instead (`analyze_audio` on a talking clip shows where the speech starts and stops), and give the user that file.
   - The channel logo, over the whole video.
   - On-screen text with `add_text`, music with `add_audio`. Keep each clip's own sound, because it holds the speech.
   - Style on-screen text like a film title, not like a caption: a display font that suits the story and can write the language, no outline, a soft dark shade behind it, and lines that appear one after another. Look at a frame of it at full size.
   - An ending over the last picture: add the last shot's end image (or `extract_frame`) as a still of 5-6 seconds. Bring in a gaussian blur with keyframes, and fade in a black colour overlay to about 0.6 opacity under the text. `adjust` alone does not darken it enough.
5. **Look before you show it.** `preview_frames` at every cut and every text, then VN's `preflight` guide.
6. **Export** at 1080p, even when the clips are 720p, because the logo and the text get sharper. Copy the file into the part's `edit/` folder as `<part>-<language>.mp4` and tell the user where it is; send it to the phone only if they are working from there. When a new version replaces an old one and the user agrees, move your own old exports to the Trash, in `edit/` and in VN's outbox. Never touch the clips or files you did not make. Record `decide` on `<video>/<part>/edit` when they approve.
7. **Other languages:** `duplicate_project`, then `replace_media` on the talking clips, `import_srt` with `replaceExisting`, and change the on-screen text. Check the frames again.
8. **The whole video:** when every part is approved, make one project from the exported parts and export it into the video's folder as `final-<language>.mp4`. With one part, the part is the final video. Record `decide` on `<video>/final`.

## Wide, vertical or both

Only when `edit_kit` returns `shape`. The clips are 16:9, and the user chooses the final shape once they are joined.

1. Build the joined clips in 16:9 first, with trims and cuts but without titles and logo. Show frames of it, and of the middle third, then ask: **vertical, wide or both?** Recommend vertical for a part that goes out as a Reel or Short, and wide for the whole film.
2. Wide: go on in this project.
3. Vertical: `duplicate_project` if they want both, then `set_aspect_ratio` 9:16, so the clips fill the frame from their middle. Where a person is off centre, move that clip with `set_crop`: width 0.316, height 1, and x from 0 to 0.684 (0.342 is the middle).
4. Add titles, logo and captions for each shape separately, because their places differ. The vertical cut removes the corner with Flow's own mark, so the logo goes in its usual place.
5. `preview_frames` at every cut, in each shape.
6. Export as `<part>-<language>-vertical.mp4` and `<part>-<language>-wide.mp4`. Record the approval of the edit when every shape they asked for is approved.

For the whole film, join the parts in the shape they choose. If a part exists in only one shape, make the other from its VN project first; it needs no new clips and no credits.

## Music

Ask which one the user wants:

- **Their own track, made with an AI music tool** such as Google Flow Music (recommended when nothing free fits). Write the prompt for them from the music brief in `script.md`: "instrumental only, no vocals", style, tempo, instruments, what to leave out, the length of the finished edit, and what happens at which time. Export the edit without music first, so they can see it while they choose.
- **A file they have.**
- **VN's library.** Say which tracks are free and what licence VN gives, before they decide.

In every case, say that the terms of the tool or library decide whether the track may be used in a public or paid video.

When the file is there, copy it into the inbox and run `analyze_audio` on it: `energy` shows where it starts, dips, builds and ends. Then:

- Line up its big moments with the cuts and with the end of the video. Prefer one unbroken stretch from start to end. Do not leave a gap in the music unless the user asks for silence.
- Set the volume with `set_keyframes`: about 0.5 without speech and 0.27-0.35 under speech, for a track near -14 LUFS. Lower than that sounds as if the music stops. Move between levels over 1-1.5 s.
- End with a slow fade of 5-6 seconds under the ending, in several keyframes that get smaller and smaller down to 0. Many tracks stop suddenly, so do not rely on their own end.
- You cannot hear it. Check the exported file with `analyze_audio`, and ask the user to listen once with sound.

## The channel logo

Every edit gets the user's logo, unless `edit_kit` says they want none. It is one picture for all projects.

**Not set yet?** Ask once: "Please send your channel logo", with a `No logo` button on the phone. A picture they send comes back in `from_phone` with its path in `picture`; pass that to `set_logo`. At the computer, copy their file into `projects/` and pass that path. If they want none, call `set_logo` with `none`. Then show them a preview frame with the logo in place.

**Keep it sharp.** Ask for the largest version they have, and keep that as the logo. VN shrinks a big picture roughly, which leaves jagged edges, so give it a copy about twice as large as the logo appears: `sips -Z 280 <logo> --out <copy>` for a 1080p export. If the logo sits in a white square, cut it out first. Compare a full-size frame of the export with the original.

**Place it** with `add_overlay` from 0 to the end of the video, on top of everything else. In a 9:16 video it is 0.13 wide and 0.073 high, with its centre at x 0.84, y 0.905, where Flow puts its own mark. In 16:9, look at a frame first and keep it square. If the picture has no transparent background, give it a round `set_mask`.

**Animate it** with one `set_keyframes` call, `replace: true`, with x and y in every keyframe. T is the length of the video:

| Time | Keyframe |
|---|---|
| 0 | scale 0.6, rotation -360 |
| 0.8 | scale 1, rotation 0, `back-out` |
| every 6 s, until 3 s before the end | scale 1 at 0 s; scale 1.12 and exposure 30 at +0.3 s, `ease-out`; scale 1 and exposure 0 at +0.8 s, `ease-in` |
| T - 1.5 | scale 1, rotation 0 |
| T - 0.5 | scale 1.1, rotation 360, `cubic` |

**Check it in the frames.** A clip that was flipped has Flow's mark on the left: move the logo to x 0.16 at that cut and back at the next one. A still that zooms carries the mark away from the corner: use keyframes on the still that keep the point under the logo in place, instead of `set_clip_zoom`.

Rules:

- VN's cloud captions, voices and AI transitions cost VN credits, and some effects need VN Pro. Stay with the free tools unless the user agrees to a price.
- The free VN plan limits the number of projects. If it is reached, ask the user which to remove. Never remove one yourself.
- Do not use `open_project` while the user is working, because it brings VN to the front. Offer it when they want to look or edit by hand.
- If the user changed the project in VN, their version is the right one. Read the changes first.
