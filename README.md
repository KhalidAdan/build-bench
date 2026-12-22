# Build bench

A checklist for building Warhammer armies, or any other miniatures.

Each unit is drawn as a sprue with one figure per model. Tap a figure when you've built it: it clips free and fills in green. The site shows how many models and points you've built, the weekly pace you need to hit a target date, and which armies are still waiting for a list.

Live at https://build.khld.dev.

- Anyone with the link can see the armies and progress. Only someone with your edit key can change them.
- It runs as one Cloudflare Worker with one D1 database. There are no packages to install and no build step.
- For one person's armies, it fits in Cloudflare's free plan.

## Deploy your own copy

You need:

- [Node.js](https://nodejs.org) in a version that's still supported
- a Cloudflare account
- a domain that's active on that account, or see [No domain?](#no-domain)

**1. Get the code**

    git clone https://github.com/KhalidAdan/build-bench.git
    cd build-bench

**2. Choose your address**

In `wrangler.jsonc`, change `build.khld.dev` to a subdomain of your own domain:

    "routes": [{ "pattern": "build.example.com", "custom_domain": true }],

Cloudflare makes the DNS record and certificate for you. If the subdomain already has a CNAME record, delete that record first or choose another name.

**3. Choose your starting armies**

`src/seed.txt` holds my armies. Replace them with yours in the [list format](#list-format), or empty the file to start with none. Do this before you first open the site, because the file is only read once.

**4. Deploy**

    npx wrangler@latest deploy

The first time, this signs you in to Cloudflare in your browser. It then creates the database, uploads the site and sets up the subdomain. Wrangler may add a `database_id` to `wrangler.jsonc`. It isn't a secret, and you can keep it.

**5. Set your edit key**

    npx wrangler@latest secret put EDIT_KEY

Type a key when it asks. Make it long and random, because the site doesn't limit wrong guesses. Keep it out of the files in this folder.

**6. Unlock**

Open the site, press **Unlock** and enter the key. That device stays unlocked for a year. To lock every device again, repeat step 5 with a new key.

### No domain?

Use Cloudflare's free `workers.dev` address. In `wrangler.jsonc`, delete the `routes` line and set `workers_dev` to `true`. The deploy command prints your address.

### Changing the subdomain later

1. Change `pattern` in `wrangler.jsonc`.
2. Run `npx wrangler@latest deploy`.
3. In the Cloudflare dashboard, open the Worker's domain settings and remove the old address if it's still listed.
4. Unlock each device again at the new address.

Your armies and ticks stay, because they're in the database.

### Trying it on your computer

    npx wrangler@latest dev

This uses a separate local database, so it can't change your live site. To test editing, first make a file named `.dev.vars` containing `EDIT_KEY=anything`. Git ignores that file.

## Using it

Once unlocked, **Add army** takes a new list and **Edit list** changes an existing one. Changes made on the site are saved straight away, with no deploy. You only deploy again after changing the code.

The boxes on the site suggest sending any army list to Claude and asking for it in "bench format". That's the format below, so include this section when you ask.

## List format

    # Army name
    game: Warhammer 40,000
    start: 2027-03-01
    due: 2027-03-31
    note: Anything you want under the title
    ## 2027-03-01
    10 Unit name | 90 | loadout or reminder
    ## Step name
    1 Big kit [vehicle] | 130 | loadout

Only the first line is required. Blank lines are ignored.

**Army details** go above the first step and the first unit. All are optional.

| Line | What it does |
| --- | --- |
| `game:` | Shown under the title. Armies with the same game are listed together, with their total points and models |
| `note:` | Shown under the title, after the game |
| `due:` | Target date, used to work out models per week |
| `start:` | With a `due:` date, plans the pace from this date if it's in the future |
| `points:` | Size of an army that has no units yet. Ignored once it has units, because their points are added up instead |

Write dates as year-month-day, such as `2027-03-01`.

**Steps** start with `##` and group units in the order you'll build them. Use a name, a date, or a date followed by a name. A date shows as "Week of 1 Mar", and models still unbuilt 7 days after it count as behind plan. Steps with no units are hidden.

**Units** are one per line: `count name [figure] | points | loadout`.

- The count is the number of models, up to 200 per line. Without one, it's 1.
- Points are for the whole line, not for each model.
- Points and loadout are optional. To give a loadout without points, leave the points empty: `5 Unit name | | loadout`.
- The figure is `[mount]`, `[bike]`, `[vehicle]` or `[monster]`. Without one, it's a model on foot.

An army with no units sits in the waiting pile. Give it a line such as `points: 2000` to show its size.

### Keeping your ticks

Ticks are matched to units by name within each army. Capital letters, accents and punctuation don't matter.

- You can change a unit's count, points, loadout, figure or step and keep its ticks.
- A renamed unit starts again from zero. Its old ticks come back if you restore the old name.
- If an army has two of the same unit, give them different names, such as `Rangers A` and `Rangers B`. Units with the same name are told apart only by their order, so moving one can swap their ticks.
- **Remove** deletes an army and its ticks for good.

Use at least one letter from A to Z or a digit in every army and unit name. The site matches names by those characters.

## Files

| File | What it is |
| --- | --- |
| `wrangler.jsonc` | Cloudflare setup: the address and the database |
| `src/worker.js` | The server: saves lists and ticks, and checks the edit key |
| `src/index.html` | The whole page |
| `src/seed.txt` | Starting armies, read once on the first visit |
