# Writing the cast

`cast.json` sits in the project folder, so every video in the project shares it. It has one entry per character, place, recurring object or narrator. A full example is in the video-pipeline skill, in `references/example/cast.json`.

| Field | For | What to write |
|---|---|---|
| `name` | all | One word in English letters, starting with a capital: `Mira`, `Old-King`. This exact name is used in the script, in Flow and in file names. |
| `kind` | all | `character` (anyone or anything that acts or speaks: a person, an animal, a robot), `place`, `object` (a product, vehicle or prop that must look the same every time) or `narrator` (a voice that is never seen). |
| `look` | characters, places, objects | The picture to make. See below. |
| `framing` | optional | How the picture is framed. Characters are "waist up, front view" unless you say otherwise; use "full body, side view" for an animal, a robot or a costume that matters below the waist. |
| `personality` | characters | Up to 500 characters: how they behave, move and look at others, and what they never do. |
| `voice` | anyone who speaks | `gender`, `traits`, `pitch`, `performance`, `line`. |

## Look

Write what a painter needs, in this order, and nothing about the story:

1. Name and age, build, skin tone, face shape, eyes, hair.
2. Marks that must never change, such as a scar or a symbol.
3. Clothes from top to bottom with exact colours and materials, then jewellery and props.
4. One resting expression.

Give exact colours ("mustard-yellow raincoat with wooden buttons"), not opinions ("beautiful clothes"). The tool adds the style, the pose, the plain background and "mouth closed" itself, so leave those out. Two characters who share scenes should differ in outline, main colour and hair, so they are not mixed up.

For a place, describe the wide view: buildings, ground, sky, time of day, light, and 2 or 3 objects that make it recognisable. No people.

For an object, give shape, size next to a hand or a person, material, exact colours, and any marking that must stay the same. If the user has a real product, use their own photo instead of describing it: `upload_image`, then approve that asset as the look.

A character whose clothes or age change is a second cast member, such as `Mira-Older`.

## Voice

- `traits`: 1-4, most important first, from: calm, wise, warm, heroic, fierce, old, young, playful, villain, sorrowful, royal, narrator, professional, energetic.
- `pitch`: low, mid-low, mid, mid-high, high. Optional.
- `performance`: age, texture, speed and habits. "A 70-year-old sailor. Low, rough, unhurried." If the project has more than one language, do not name a language here, because the same voice speaks all of them. Moods for a single line belong in the script.
- `line`: a line they are likely to say, up to 120 characters, in the main language. Replace it with a real one when the script is approved, because the user will choose the voice by listening to it.

Characters who never speak have no `voice`. Give the characters clearly different voices.
