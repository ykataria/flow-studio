# How it works

[← Back to the start](../README.md)

## The steps

You approve each row before the next one that depends on it can start.

| Step | What happens | You decide | Credits |
|---|---|---|---|
| Setup | Claude asks about topic, length, language, format and style, and shows a rough cost | The plan | 0 |
| Outline | Three angles, then parts, cast and ending | Outline | 0 |
| Script | Every shot, line, sound and the music brief | Script | 0 |
| Looks | 2 pictures for each character, place and object | Which one | Normally 0 |
| Voices | The best 2-3 of 28 voices read a line for you | Which one, by ear | 0 |
| Characters | Look, voice and personality are saved in Flow | - | 0 |
| Shot list | Each shot with length, camera and price. Checked for mistakes first | The list and the total | 0 |
| Images | The start, and often the end, of every shot | Each picture | Normally 0 |
| Clips | One at a time, shown to you each time | Each clip | Yes |
| Edit | Cut in VN, with music, titles, logo and captions | Each part, then the final video | 0 |

A video can have several parts, usually of 30-90 seconds. Finish one before starting the next, so what you learn makes the next one better.

## Three kinds of shot

| Kind | For | Made with | Price at 720p |
|---|---|---|---|
| Talking | Anyone who speaks, or a narrator | Omni, with the saved character and voice | 3 credits a second (6 after the 10th), for each language |
| Action | Movement without speech | A start image and an end image. Veo Lite or Omni | 10 for 8 seconds, or 3 a second |
| Still | Places, objects, pauses | One image, moved in the edit | 0 |

Prices as seen in December 2026. The real price is read from Flow before every clip.

## Where things are

```
projects/                      private: git ignores it
  channel-logo.png             used in every edit
  <project>/                   characters, voices and style, shared by all its videos
    PROGRESS.md                where things stand and what comes next
    project.json  cast.json    your setup answers, and the cast
    videos/<01-name>/
      outline.md
      parts/part-01/
        script.md  shots.json  images/  clips/  edit/
      final-<language>.mp4
data/  logs/                   this computer's own records: jobs, settings, open questions
```

Everything is an ordinary file, so nothing is lost between sessions. Say **"continue"** and Claude reads where you were.

## The rules that protect you

**Your credits**

- No clip can be made until its shot list, images and characters are approved.
- Flow's price is read before every clip. If it is higher than agreed, the job stops before anything is paid.
- Above **50 credits a day** it asks you first, for each clip. Your yes covers only that clip.
- A crash never causes a second charge. The job is written down before Generate is pressed, and resuming only looks for the result.

**Your decisions**

- Every approval is saved with your own words.
- Change something later, and only what depends on it opens again.
- Every approval can be undone. Credits that were already used do not come back.

**Your account**

- There is a random break between one image or clip and the next.
- If Flow reports unusual activity, everything stops. [More about this](safety.md#flow-may-block-you).
- Your Google login and the Telegram token are in `~/.flow-studio`, outside this folder, so sharing the folder does not share them.
