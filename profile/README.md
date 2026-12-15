# Editing the profile

Everything on the profile page is drawn from one file, [`config.json`](config.json), plus live numbers from GitHub. Don't edit the top-level `README.md` or anything in `cards/` by hand: the Action redraws them and your edit will be overwritten.

## Change something

1. Open `profile/config.json` on GitHub and click the pencil icon (or pull the repo first if you edit locally: the Action commits to `main` every day).
2. Make the change and commit it to `main`.
3. The **Profile cards** Action runs on that push, redraws the cards and commits them. Give it about a minute, then reload the profile.

## What each field does

| Field | Where it shows |
| --- | --- |
| `name` | The pixel name in the header. Letters A to Z and spaces only. Keep it short: about 10 characters fit. |
| `fullName` | Read out by screen readers in place of the pixel name. |
| `role`, `location`, `website` | The lines under the name. The header links to `website`. |
| `photo` | The square-pixel portrait. `crop` picks the square of `avatar.jpg` to use (`left`, `top`, `size` in pixels); `round` masks it to a circle. |
| `about` | The git log. Newest first; each entry has a `message` and a `date` (any text, e.g. `"today"` or `"2024"`). The last one reads best starting with `init:`. |
| `stack` | The tool grid, 8 per row. `icon` is a [Simple Icons](https://simpleicons.org) slug. If a brand isn't there, use `draw` instead with one of `sheet`, `database`, `brush`, `globe` or `linkedin`. |
| `projects` | The project cards. `repo` is the repository name, used to show its main language from GitHub (`language` is the fallback); `url` is where the card links. |
| `links` | The small cards at the bottom. Same `icon` / `draw` choice as `stack`. |

The stats, languages and contribution graph come from GitHub and need no editing.

## Run it yourself

```bash
npm ci
GITHUB_TOKEN=<a token that can read your public repos> npm run build
```

Without a token the cards are drawn with sample data and say so. Open `profile/preview.html` to see every card in light and dark side by side.

## Files

| Path | What it is |
| --- | --- |
| `config.json` | Everything you edit. |
| `avatar.jpg` | The photo the header portrait is made from. |
| `fetch.mjs` | Reads commits, pull requests, stars, languages and the contribution calendar from the GitHub API into `data/github.json`. |
| `render.mjs` | Draws every card as an animated SVG in light and dark, and writes the top-level `README.md`. |
| `cards/` | The generated cards. |
| `../.github/workflows/profile-cards.yml` | Runs fetch and render daily at 04:23 UTC, on every push that changes the profile, and on demand from the Actions tab. |
