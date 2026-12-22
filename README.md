# Build bench

A checklist for building Warhammer armies, or any other miniatures.

Each unit is drawn as a sprue with one figure per model. Tap a figure when you've built it: it clips free and fills in green. The site shows how many models and points you've built, the weekly pace you need to hit a target date, and which armies are still waiting for a list. A calendar plans the work in weeks for one or two builders, checks it against the hours you have, and keeps track of the time you've spent.

Live at https://build.khld.dev.

- Anyone with the link can see the armies and progress. Only someone with your edit key can change them.
- It runs as one Cloudflare Worker with one D1 database. There are no packages to install and no build step.
- For one or two people's armies, it fits in Cloudflare's free plan. An open page looks for changes once a minute, which reads one row when nothing is new.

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

### Two builders

Everyone shares the one edit key. The first unlocked device asks for two names, and each device then asks once who's building. Change either in **Settings**. The site is public, so anyone with the link sees the names.

- Ticks and time are saved with the name of whoever is using that device.
- Ticks add up. If you each tick two models in the same squad at the same moment, or one of you is offline, the squad gains four. A squad never goes past its size.
- An open page looks for the other person's changes about once a minute, but not while you're dragging or have a form open.
- If you both change the same step or unit, the second change is refused and the page shows the latest.
- Changing a builder's name in **Settings** updates every list to match.
- To choose who builds something, tap the badge with the builders' initials on an army, a step or a single unit. A unit follows its step, and a step follows its army, until you choose otherwise.
- To change who built models that are already logged, tap that day in the calendar, then the badge beside them.

### The calendar

**Month** has one row per week, starting on Monday. Bars are what you've planned: a whole step, a single unit, or a group you made. Day cells show how many models each person built. Each week compares planned hours with the hours each person has. **Year** has one bar per army with its target date marked. Tap a month to open it.

- **Plan a step:** tap it in the undated list, then tap a week. The next step in that army is picked up for you, so you can lay out a whole army with a tap each. With a mouse, you can drag instead: onto a week, by the dotted edge to stretch over more weeks, or back to the undated list.
- **Plan one unit:** open its step in the undated list and tap just that unit. If the step already has a date, tap its bar, then **Plan alone** beside the unit. The rest of the step stays where it is. **Put back** in the step undoes the split.
- **Make your own group:** press **Plan…**, tick units from any of an army's steps and give the group a name. It then moves, stretches and fills as one. Tap its bar to change what's in it or break it up. Leave the name empty to plan each unit on its own.
- **Fill** lays out what's left of one army in list order, inside your free hours. It keeps steps and groups whole unless you tell it to go unit by unit, which still keeps your own groups together. **Push back** brings late work to this week and moves later work only as far as it needs. Both show the new finish dates before anything is saved.
- **Hours:** set your usual hours in **Settings**. Tap a week's heading to change that week, such as 0 when you're away.
- **Undo** takes back your own last change on that device. It leaves alone anything someone has changed since.
- A long step uses each week's free hours in turn. Whatever doesn't fit shows as over in its last week.

Changing the plan needs a connection. Ticks and time don't: they wait on the device until it's back online.

### Hours and time

The calendar measures work in hours, because points don't say how long something takes. "~" marks an estimate, which counts only unbuilt models. The starting minutes per model are 20 for foot, 45 for a single foot model, 30 for a mount, 40 for a bike, 150 for a vehicle and 180 for a monster. Change them in **Settings**, or give a unit its own hours in its [tag](#list-format).

Start the timer on a step, unit or group to record real time, or add time by hand. The timer runs on the device you started it on. Once something with time logged is finished, **Settings** shows your real minutes per model beside the estimates.

To tick models you built long ago, first check **Ticks are for models I built earlier** in that army. They stay ticked but are left out of the daily history and the last 7 days.

## List format

    # Army name
    game: Warhammer 40,000
    start: 2027-03-01
    due: 2027-03-31
    builder: Sam
    note: Anything you want under the title
    ## 2027-03-01
    10 Unit name | 90 | loadout or reminder
    ## 2027-03-08 to 2027-03-21 Step name @both
    1 Big kit [vehicle 5h] | 130 | loadout
    5 Bikers [bike] {2027-03-15} | 100
    1 Captain {2027-03-01 Weekend heroes} | 80

Only the first line is required. Blank lines are ignored.

**Army details** go above the first step and the first unit. All are optional.

| Line | What it does |
| --- | --- |
| `game:` | Shown under the title. Armies with the same game are listed together, with their total points and models |
| `note:` | Shown under the title, after the game |
| `due:` | Target date, used to work out models per week |
| `start:` | With a `due:` date, plans the pace from this date if it's in the future |
| `builder:` | Who builds this army: one of the two names in **Settings**. Without one, it belongs to both |
| `points:` | Size of an army that has no units yet. Ignored once it has units, because their points are added up instead |

Write dates as year-month-day, such as `2027-03-01`.

**Steps** start with `##` and group units in the order you'll build them. After the `##`, all optional and in this order:

- **When:** a date plans the step for the week that date falls in. `2027-03-08 to 2027-03-21` plans it over several weeks. A step still unfinished when its last week ends counts as late.
- **Name:** anything you like.
- **Who:** `@Name` or `@both` at the end, if it's different from the army's builder.

The calendar writes dates and names here for you. It never renames a unit or changes the order of the list. Steps with no units are hidden.

**Units** are one per line: `count name [figure hours] @Name {when group} | points | loadout`.

- The count is the number of models, up to 200 per line. Without one, it's 1.
- Points are for the whole line, not for each model.
- Points and loadout are optional. To give a loadout without points, leave the points empty: `5 Unit name | | loadout`.
- The figure is `[mount]`, `[bike]`, `[vehicle]` or `[monster]`. Without one, it's a model on foot.
- Hours are how long the whole line takes, not each model: `[monster 6h]`, or `[6h]` for models on foot. Without them, the minutes in **Settings** are used.
- `@Name` or `@both` says who builds the unit, if it's different from its step. Hours for a shared unit are split evenly.
- `{when group}` plans the unit apart from its step. It can hold a date or dates, written as for a step, a group name, or both. Units in the same army with the same group name are planned together. `{no date}` keeps a unit out of its step without a week. The calendar writes these for you.

An army with no units sits in the waiting pile. Give it a line such as `points: 2000` to show its size.

### Keeping your ticks

Ticks are matched to units by name within each army. Capital letters, accents and punctuation don't matter.

- You can change a unit's count, points, loadout, figure, hours, builder, week, group or step and keep its ticks.
- A renamed unit starts again from zero. Its old ticks come back if you restore the old name.
- If an army has two of the same unit, give them different names, such as `Rangers A` and `Rangers B`. Units with the same name are told apart only by their order, so moving one can swap their ticks.
- **Remove** deletes an army, its ticks and its logged time for good.

Use at least one letter from A to Z or a digit in every army and unit name. The site matches names by those characters.

## Files

| File | What it is |
| --- | --- |
| `wrangler.jsonc` | Cloudflare setup: the address and the database |
| `src/worker.js` | The server: saves lists, ticks, hours and time, and checks the edit key |
| `src/index.html` | The whole page |
| `src/seed.txt` | Starting armies, read once on the first visit |
