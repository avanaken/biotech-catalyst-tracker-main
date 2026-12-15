# Trial record watch: how to run it

Nothing runs this on a schedule. Run it by hand when a fresh look is wanted (weekly is enough: records change slowly).

1. See what changed, without writing anything:

   ```bash
   node scripts/registry-watch.mjs --dry
   ```

   It pulls every company-sponsored Phase 1 to 3 drug trial that is open on ClinicalTrials.gov (about 12,400 records, about a
   minute) and compares it with `data/src/registry-watch/snapshot.jsonl`, the copy kept from the last run. It prints the counts
   and each change at a company the tracker covers.

2. Record it:

   ```bash
   node scripts/registry-watch.mjs
   ```

   This writes `data/src/registry-watch/events.json` (what changed) and replaces `snapshot.jsonl` with today's copy.

3. Read the list and write `data/src/registry-watch/read.json`. Until this is done the tab shows the changes with no notes:
   the build drops notes whose `baseline` and `today` differ from the new `events.json`.

   ```json
   {
     "reviewed": "YYYY-MM-DD", "baseline": "<events.json baseline>", "today": "<events.json today>",
     "notes": [{ "nct": "NCT…", "kind": "<the event's kind, exactly>", "trial": "what the trial is, in one line",
                 "change": "what the record now shows", "announced": "yes | partly | no", "sources": ["https://…"],
                 "meaning": "what it means for the drug and the company", "weight": "high | medium | low",
                 "record": "what the tracker's record should say, or null" }],
     "picks": [{ "nct": "NCT…", "sponsor": "…", "listed": "ticker and exchange, or private", "kind": "…", "change": "…",
                 "announced": "…", "sources": ["https://…"], "meaning": "…", "weight": "…" }],
     "notConfirmed": ["what could not be checked in a company document"], "notFound": ["what was looked for and not found"]
   }
   ```

   Rules for the read:

   - Every change at a covered company gets a note (the tests check this). `picks` are a handful of late-stage changes at
     companies the tracker does not cover.
   - `announced` is whether the company has said it in a filing or release, with the address in `sources`. A change found only
     on a news site goes in `notConfirmed`.
   - `weight` is `high` when the change moves the date or the odds of an event the tracker carries, or stops a late-stage trial;
     `medium` when it is worth knowing; `low` for housekeeping (a renamed sponsor, a small date move, a trial closing as planned).
   - A record is what the company told the registry, often weeks late. A moved date is not a failed trial.
   - The SEC's document archive refuses scripts. Read filings in a browser or through a page reader, and do not work round a refusal.
   - The read does not change a company's record. A change that should move a date or an odds figure goes through the daily
     update's rules (`scripts/rnpv-daily-prompt.md`).

4. Build, test and commit the sources and the built data together:

   ```bash
   node scripts/build-data.mjs
   ```

   ```bash
   npm test
   ```
