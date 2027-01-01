# shots.json

One file per part: `{"shots": [...]}`. Start from [example/shots.json](example/shots.json), which passes `check_part`. The check knows the rules below, so fix what it reports instead of arguing with it.

## Choose the kind of shot

| Kind | Use for | How it is made | Cost at 720p |
|---|---|---|---|
| `talking` | Anyone speaking, on screen or as narrator | `references`: saved characters with their voices, plus up to 3 images | Omni, 3 per second (6 per second after the 10th), **per language** |
| `action` | Movement without speech | `frames`: a start image and, ideally, an end image | Veo Lite: 8 seconds, 10 credits. Omni: 3-10 seconds, 3 per second |
| `still` | Places, objects, titles, pauses | One image in slot `ref1`, moved in the edit | 0 |

Flow cannot use saved voices together with start/end images. That is why speech always uses `references`.

Use the end image whenever the action must finish in a certain pose. It is the strongest control there is. For a longer action, chain two shots: the second starts with `"use": "s01.end"`.

An action shot can use `references` instead of `frames` when exact framing matters less than having the right characters in a new place.

## Fields

| Field | Notes |
|---|---|
| `id` | `s01`, `s02`; later additions `s02b` |
| `section` | hook, situation, beat, payoff, close |
| `kind`, `seconds`, `mode`, `model`, `resolution` | See above. Leave out `mode`, `model` and `resolution` for the defaults: talking uses references with omni; action uses frames, with veo-lite at 8 seconds and omni at 3-7, 9 or 10. |
| `characters`, `place` | Names from `cast.json`. List every character who can be seen, including in the images. |
| `action`, `camera` | Plain words for the user's shot table. The camera also has to be in `video_prompt`. |
| `lines` | `speaker`, `text` per language, `delivery`. Text must match `script.md` word for word. A narrator can speak without being in `characters`. |
| `sfx`, `on_screen_text` | On-screen text is added in the edit, never by Flow. |
| `images` | `slot` is `start` or `end` for frames, `ref1` to `ref3` for references. Each has a `prompt` with `references`, or `use` to take an earlier image. |
| `video_prompt` | See below |

`references` inside an image can be `"@Name"` (the approved look) or an earlier image such as `"s01.start"`.

## Wide clips that are also cut to vertical

If the project has `also_vertical`, the vertical cut keeps only the middle third of each picture. The tool adds "stays in the centre of the frame" to every image and talking clip. You plan for it:

- One person per shot, in the middle. For two people, use two shots, or one behind the other.
- Put nothing the story needs near the left or right edge: no second face, no clue, no door that matters.
- People enter and leave towards or away from the camera, or through a cut, not across the picture.
- Look at the middle third of every result before you show it, and say if something important is outside it.

## Image prompts

- First image of a place: describe the framing, and reference the place, the characters and the objects in it.
- An object such as a product: reference `@Name` in every image that shows it, so it keeps its shape and colours.
- Next images: reference the previous one and say "Keep everything identical, but..." followed by the one change. Change one thing per image.
- Say where people stand and look: "standing behind @Mira, on the right, looking left".
- For a talking shot, the reference image is usually the empty place. The character comes from the saved character.

## Video prompts

The tool adds the style, the spoken line with its language and delivery, silence for people who do not speak, sound effects, "one continuous shot" and "no music, no captions". Do not write any of these yourself.

- **frames:** write only what moves: the subject, then the surroundings, then the camera. Do not describe the picture again. No character is attached here, so say "the archer on the left" instead of `@Name`. If there is an end image, say that the clip ends on it.
- **references:** framing, who and where, one action, then the camera. Use `@Name` for people.
- One action that fits the time. "Raises the bow and draws the string" fits 8 seconds. A fight does not.
- Give the camera one instruction, or say it stays still.
- Contact, crowds, writing and fast turns often break. Suggest them with sound, dust, shadows or a cut.
