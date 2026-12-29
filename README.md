# Geassian Score Distributor

**Normalise your MyAnimeList (MAL) scores.** Geassian Score Distributor is a free browser extension that re-ranks your own
anime ratings into a normal distribution, or bell curve, and keeps them there as you finish new shows.

*Normalisation of the Rebellion.*

> Unofficial. Not affiliated with or endorsed by MyAnimeList. List data comes from the MyAnimeList API.

**[Watch the demo on YouTube](https://www.youtube.com/watch?v=NSPvSclG7KI)** (14 minutes, with chapters)

[![I Made an Extension That Fixes Your MyAnimeList Scores](https://img.youtube.com/vi/NSPvSclG7KI/maxresdefault.jpg)](https://www.youtube.com/watch?v=NSPvSclG7KI)

![The dashboard, with scores before and after](docs/dashboard.png)

## What it does

- **Fits your scores to a bell curve.** You set the centre and spread, and see the result first.
- **Lets you decide.** Shows with the same score move together. When a group has to split, you get a
  quota, such as "pick the weakest 7 to move down to 6", and click or drag that many across the line.
- **Skips what you're unsure about.** Leave a whole group unchanged, or move a few and leave the rest.
- **Places new shows.** Rate a finished show, then put it in order with five others. If it comes out on
  top it faces the next score up, and if it comes last it moves down.
- **Joke 10s.** You can keep 10 for meme picks and rank everything else from 1 to 9.
- **Can be undone.** Your own scores are stored separately and one button puts them back.

![Choosing which shows move down](docs/sorting.png)
![Placing a new show against five others](docs/placing.png)

## Is this for you?

- Nearly everything on your list is a 7, 8 or 9, and the scores have stopped meaning much.
- You want to normalize or rescale your MAL scores without editing hundreds of shows by hand.
- You want 5 to mean average and the full 1 to 10 scale to be used.
- You can't decide which of your 8s are really 7s, and want help ranking them.

It changes the scores on your own list. It doesn't change the community scores shown on MyAnimeList.

## Install

**[Download the latest release](https://github.com/pengwis/geassian-score-distributor/releases/latest)**

Tested in Chrome. Edge and Opera are built on the same base but haven't been tested yet.

1. Read the [privacy policy](PRIVACY.md).
2. Download `geassian-score-distributor.zip` from the [latest release](https://github.com/pengwis/geassian-score-distributor/releases/latest) and unzip it somewhere permanent.
3. Open `chrome://extensions` and turn on **Developer mode**.
4. Choose **Load unpacked** and pick the `geassian-score-distributor` folder.
5. Follow the steps on the dashboard. You'll make a free MyAnimeList Client ID, which takes a few
   minutes. Use your own and don't share it, as MyAnimeList's API agreement doesn't allow that.

Nothing on your list changes until you choose **Update scores on MAL**.

**Updating:** download a backup from the dashboard, replace the files in the folder, then press the
reload arrow on the extension's card. Don't remove the extension, because that deletes your saved scores.

## Good to know

- Skipped shows keep the score they have on MAL, so the curve isn't exact until you sort them.
- One new show can nudge a few others by a point.
- Your list is checked about 30 seconds after you save an entry on the MAL site, and every 30 minutes
  while the browser is open. If more than 10% of your list (at least 20 shows) would change at once,
  it waits for your review.
- Use automatic updates in one browser only.
- If the browser isn't opened for about a month, you'll need to connect again.
- After reinstalling, connect and then choose **Load backup**.

## For developers

There is no build step: `extension/` is the extension. The ranking logic is in `extension/core.js`.
Run its tests with `node test/core.test.mjs`.

## Licence

[MIT](LICENSE), by pengwis.
