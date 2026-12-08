# Biotech catalyst tracker

A local dashboard that tracks the biotech stocks with the most significant catalysts over the next 18 months, values each drug in their pipelines with a risk-adjusted NPV (rNPV) model, and compares each drug with the others in its therapeutic class.

- **Companies** (the home page): every fully researched company, with each of its drugs valued, sorted by rNPV per share against the share price, so the largest gaps come first. Value after costs and the stress test are beside it, with the drug the value rests on and the next major catalyst; click a column heading to sort by it. The search box above the list finds a company by name, ticker, drug or disease, and says so when a name is only in the first-pass list or not covered at all. Click a company for its pipeline, each drug's rNPV, probability of success and of FDA approval, catalysts and sources. Peak sales, probability of approval and the discount rate are editable; the valuation re-prices as you type.
- **Catalyst**: the ranked list of the stocks with the most significant catalysts over the next 18 months, and the catalyst calendar. This was the Companies tab until 8 Dec 2026; the calendar's old address (`#/companies/calendar`) still opens it.
- **Therapeutic categories**: every tracked drug against the approved and pipeline drugs it competes with: mechanism, dosing, efficacy, safety, and where the tracked drug stands. The best-in-class screen names the drug to beat in each class and grades the evidence that a tracked drug beats it.
- **Value screen**: which companies are priced below the model value. Every fully researched company is ranked by rNPV per share against its price, with the reason it is priced there; below that, a first pass over the wider universe of US-listed biotechs.
- **Best-in-class watch**: unapproved drugs, in any class, whose reported results are in line with or ahead of the drug to beat on the class's headline measures. Phase 2 and earlier is shown first. A flag is a reason to look, not a finding.
- **New mechanisms**: the tracked drugs that work in a way no approved medicine does, ranked by how interesting the mechanism is, with the odds of approval and the rNPV from the company models beside each.
- **Method**: how the list was chosen and how each number is built.

Research is a snapshot dated in `data/src/config.json` (`asOf`). It is analysis for discussion, not investment advice.

## This copy

This folder is a standalone copy of `research/sectors/biotech/` from the investing-terminal repo, taken from its main branch on 7 Dec 2026 (all 249 files were identical to main; 110 companies, research as of 25 Nov 2026). Here the folder itself is the project root.

- **Run it on localhost:** `npm start` (or `node server.mjs`), then open http://localhost:4173. There is no install step: the server has no dependencies (Node 18+). `PORT=5000 npm start` uses another port.
- **Deploy it:** the `vercel.json` in this folder works with this folder as the project root (no Root Directory setting is needed).
- The two sections below that describe the terminal ("Inside the terminal" and "On its own (Vercel)", including `biotech-plugin.mjs` and the Root Directory) describe the original home and do not apply here.
- Nothing refreshes this copy by itself: prices and data stay as of the snapshot until you run the refresh commands below.

## Inside the terminal

This folder sits in the terminal repo at `research/sectors/biotech/` and shows in the terminal at Research > Sectors > Biotech (`/biotech`). `biotech-plugin.mjs` at the repo root serves the page, its styles and scripts and the generated `data/*.js` at `/research/sectors/biotech/`, under `npm run dev` and in the built site. The research sources in `data/src/`, the scripts and the exports are not part of the built site (under `npm run dev` the plugin does not list them, but Vite's dev server can read any file in the repo). Inside the terminal the page follows the terminal's light or dark theme and takes live prices from the terminal's `/api/quotes`. The folder has its own `package.json` with `"type": "commonjs"`: the terminal is an ES module project, and the data build loads `js/rnpv.js` as a plain script.

The commands below are run from this folder. After a data change, rebuild (`node scripts/build-data.mjs`) and commit the regenerated `data/*.js`: the terminal serves those files as they are. The workbook in `exports/` is a snapshot too; re-export it (below) when the numbers change.

The terminal mirrors the tracker's route in its own address (`/biotech#/company/COGT`), so a link to a view works there and Back and Forward step through the views. The page loads two things from outside the repo: Highcharts from jsDelivr (a pinned version with an integrity hash in `index.html`; change the two together) and its fonts from Google Fonts.

## On its own (Vercel)

The folder can also be deployed by itself as a static site: point a Vercel project's Root Directory at `research/sectors/biotech`. `vercel.json` in this folder sets the build (`node scripts/build-site.mjs`), the output folder (`public/`) and the response headers, and it overrides whatever framework preset or build command the project has in the Vercel dashboard. Only the files the page loads are published; the research sources in `data/src/`, the scripts, the Excel export and `server.mjs` are not. A static site has no quote service, so prices come from the snapshot. The terminal's password gate does not cover a site deployed this way: anyone with the address can read it unless the Vercel project has its own protection.

## Run it

```bash
node server.mjs
```

Then open http://localhost:4173. The server has no dependencies (Node 18+). It serves the app and proxies delayed quotes from Yahoo Finance so prices and the rNPV-versus-price gap stay current; only ticker symbols leave the machine.

You can also open `index.html` straight from disk. Everything works except live prices (the snapshot is used) and, without an internet connection, the charts (Highcharts and the fonts load from a CDN; the tables carry the same figures).

## Refresh prices in the snapshot

```bash
node scripts/fetch-prices.mjs
node scripts/build-data.mjs
```

Run it after the US market close. The snapshot is read as closing prices: a live quote from before the close of the snapshot's day counts as older than the snapshot and is not shown.

## Export to Excel

```bash
node scripts/build-data.mjs --export /tmp/biotech-export.json
```

```bash
python3 scripts/export_excel.py /tmp/biotech-export.json exports/biotech-catalyst-tracker.xlsx
```

Needs the XlsxWriter package (`pip install xlsxwriter`). The workbook lists every researched company, bench included, with the drug-level pipeline (including each drug's standing in class and best-in-class status), the catalyst calendar and sources. Valuation cells are live formulas.

## Daily rNPV updates

A scheduled session (`biotech-rnpv-daily`, every evening) follows `scripts/rnpv-daily-prompt.md`: it finds the day's news for the tracked companies (trial results, FDA decisions, quarterly sales, balance sheets, moved dates), edits those companies' inputs by the written rules, rebuilds, and records what moved. The **Daily changes** tab shows each day's entry; the session's last message is the same summary.

- `scripts/rnpv-log.mjs` measures, it does not decide: it values every company with `js/rnpv.js` before and after the day's edits, and writes the per-drug and per-company differences, with the session's reasons and source links, to `data/src/rnpv-log.json`. `data/src/rnpv-baseline.json` is the valuation as of the last logged day (the next day's "before"). `build-data.mjs` publishes the last 120 days to `data/changes.js`.
- Value per share does not use the share price, so a stock move alone never appears; only a change to a drug's inputs, the balance sheet or the share count does. The valuation date (`DEFAULTS.valuationDate` in `js/rnpv.js`) is fixed at 25 Nov 2026 and is not rolled forward by this job: rolling it would move every rNPV at once and belongs to a deliberate re-base (`node scripts/rnpv-log.mjs --baseline` afterwards).
- Probabilities move by the rules in the prompt (base rates by stage, binary events move fully, anything else at most 25 points a day). The session never changes margins, discount rates, loss-of-exclusivity years, class comparisons or the value-screen text, never adds a drug or company, and leaves acquisitions and secondary-source-only news in a "needs your decision" list.
- To undo a day: `git revert` its commit, then `node scripts/build-data.mjs` and `node scripts/rnpv-log.mjs --baseline`.
- `config.json`'s `asOf` is the date of the original research pass and is not moved by the daily job; the Daily changes tab says when the model last changed.
- The **Weekly changes** tab is the same log added up by week, Monday to Sunday, in the page itself (`weeklyChanges` in `js/app.js`): a company's week runs from its value before its first logged change that week to its value after its last one, a drug's likewise, a week with a single change repeats that day's own figures, and each day's reason is listed with its date. It has no job and no data file of its own, so it is always as current as the daily log.

## Agent view (the agent's own adjustments)

A second scheduled session (`biotech-judgment-daily`, every evening after the rules-based update) follows `scripts/judgment-daily-prompt.md`. It may hold a view of its own on a drug's probability of approval or peak sales. The views live in `data/src/judgment.json` and nowhere else: the company files, the rNPV log and every other tab are rules and sources only, and never read them. The build values each company a second time on a copy with the active views applied and writes `data/judgment.js`; the **Agent view** tab shows the model value and the adjusted value side by side.

- **Limits, enforced by `build-data.mjs --strict`** (an entry that breaks one is a build error): a probability moves at most 25 points from the model's figure at review, peak sales at most a factor of two; each view needs a rationale, a counterargument, an evidence link and a confidence; it lasts at most 45 days; and it is not shown until a second agent has argued against it (`review.verdict` keep, trim or reject).
- **Track record:** a view that turns on a dated binary event carries a `forecast` (the event, `resolveBy`, the model's probability and the agent's). When the event happens the session records the `outcome`, and the tab scores both probabilities by squared error. Until about 20 events have resolved the comparison says little. If the agent does not beat the model's own odds, switch the overlay off: empty `overlays` in `judgment.json` and rebuild, or stop the task.
- The session never edits a model input; where it thinks one is wrong it says so in its final message ("needs your decision").

## How the data is organised

```
data/src/config.json            ranking, as-of dates, price snapshot, asset -> category map
data/src/companies/<TICKER>.json  one research record per company
data/src/categories/<id>.json     one record per therapeutic class
data/src/bic/<id>.json            one best-in-class record per class (same id as the category)
data/src/value/firstpass.json     the value screen's first pass: one quick record per company in the wider universe
data/src/mechanisms.json          the New mechanisms tab: labels and four judgments for each drug with a new mechanism
data/*.js                       generated by scripts/build-data.mjs; do not edit by hand
js/rnpv.js                      the valuation engine (used by the app and the build script)
js/app.js, js/charts.js         the interface; charts follow the house Highcharts style
```

`config.json` also carries `bench`: companies already researched to the same depth (their files are in `data/src/companies/`) but not in the published ranking. Move a ticker from `bench` to `ranking`, map its drugs to categories, and rebuild to publish it.

`node scripts/build-data.mjs` validates every record (stages, probabilities, dates, share counts, links between catalysts, drugs and categories), prints a valuation summary per company, and writes the `data/*.js` files the app loads.

## Add a company

1. Research the company and write `data/src/companies/<TICKER>.json` using an existing file as the template. The fields the model uses per drug:
   - `stage`: Preclinical, Phase 1, Phase 2, Phase 3, Filed or Approved
   - `peakSalesUSDm`: worldwide end-market sales in the peak year, before probability weighting
   - `netMarginPct`: the company's pre-tax profit as a share of those end-market sales (about 60-70 for an owned specialty drug, half that for a 50/50 profit share, the royalty rate if a partner sells it)
   - `launchYear`, `yearsToPeak`, `loeYear` (loss of exclusivity), `currentAnnualSalesUSDm` for marketed drugs
   - `remainingDevCostUSDm`, `milestonesUSDm`
   - `posNextCatalystPct`, `posApprovalPct`, `posBaseRatePct`, `posRationale`
   - `catalysts[]` with `date` (best single date), `windowEnd` (last day of the guided window), `importance`, `assetId`
2. Add the ticker to `ranking` in `data/src/config.json`, and map each of its drugs to a category in `categoryMap` (`"TICKER:asset-id": "category-id"`).
3. Add or extend the matching `data/src/categories/<id>.json` so the drug is compared with its class (mark it `"tracked": true` and add a `trackedAssessments` entry). To screen it for best in class, add or extend `data/src/bic/<id>.json`; without an entry there the drug shows as "Too early to tell".
4. Run `node scripts/fetch-prices.mjs TICKER` and `node scripts/build-data.mjs`, and fix anything the build reports.

Asking Claude to "add <company> to the biotech tracker" in this folder follows the same steps.

## Value screen

The catalyst list answers "where are the big events"; the value screen answers "what is priced below the model value". It has two layers.

- **First pass** (`data/src/value/firstpass.json`): every US-listed biotech and pharma company between $200M and $15B that develops or sells its own branded drugs, each with a balance sheet and up to four drugs from one quick analyst pass. The build values them with the same engine and writes `data/value.js`. These figures run generous, use basic share counts where no diluted count was found, and have had no second check; they decide what gets researched properly.
- **Deep dives** (`valueRanking` in `data/src/config.json`): the first 20 companies, which three independent reviewers picked from the 40 cheapest-looking first-pass names above $250M, researched from primary sources with a second analyst check (the catalyst list's process, on a lighter research model) and given a `valueCase` in their company file: why the price is low, what the market fears, what would settle it, what would make it a trap, and a read (Mispriced on the evidence, Cheap for a reason, Value trap risk, Not cheap on closer look). They appear on the Value screen tab and have company pages, but no rank on the catalyst list and no class comparison.

To add a company to the value screen, write its company file with a `valueCase`, add the ticker to `valueRanking`, run `node scripts/fetch-prices.mjs TICKER` and rebuild.

### Second round and asset grades (28 Nov 2026)

The second round asked a narrower question: which companies trade below or near their rNPV and own assets worth holding for ten years.

- **Quick read of the first pass** (`triage` on a record in `firstpass.json`): the 129 unresearched companies whose quick model value was no more than 10% below the price were scored 1 to 5 by three judges, on long-term asset quality (`assets`), on whether the discount survives a hard look (`skeptic`) and on staying power (`stayingPower`). The scores come from first-pass notes and the judges' own knowledge, not from research. The first-pass table shows the asset score; the expanded row shows all three with their reasons.
- **Second-round deep dives**: companies scoring 3 or better on assets (55 of the 129), ordered by asset score and then by the judges' vote; the first 48 were researched the same way as the first 20, in two tranches of 24, and carry `picked: true` in their `triage`. `valueRanking` now holds 81 companies: these 68; Generate Biomedicines (GENB), researched on request on 30 Nov 2026 although its quick model value was below the price; Olema Oncology (OLMA), researched on request on 1 Dec 2026 although the judges had scored its assets 2 of 5; Alumis (ALMS), DBV Technologies (DBVT), Atea (AVIR) and Vanda (VNDA), researched on request on 6 Dec 2026 after a scan of trial results found a positive late-stage trial at each; and Allogene (ALLO), Agenus (AGEN), Rigel (RIGL), Cullinan (CGEM), ORIC (ORIC), Benitec (BNTC) and Monte Rosa (GLUE), researched on request on 7 Dec 2026 after the registry scan listed a drug with a new mechanism at each. Two of those listings did not become assets: Agenus is only a partner on another sponsor's trial of CR6086 and has no economics in it, and Cullinan had stopped CLN-619 in November 2025 although the registry still shows its trials as active. Of the seven left, DBVT is now researched (above); the other six (AAPG, BHVN, HELP, RARE, REPL, SVRA) have not been researched.
- **Challenge of the strongest reads**: every "Mispriced on the evidence" read from the second round went to two skeptics, one on what shareholders receive after overhead and dilution and one on the inputs. All four came from the first tranche and none survived both; the second tranche produced none.
- **Catalyst-list companies** priced below the model, or with a model value no more than 10% below the price, were given a `valueCase` too (nine of the 29). The rest show "Above the model value" on the tab.
- **Long-term assets** (`longTermAssets` in a company file): `grade` (Franchise, Solid, Unproven or Short-lived; the Method tab defines each), `anchorAsset`, `reason`, `exclusivityThrough`, `threats`, and `checked` (a second reviewer, told to downgrade when in doubt, confirmed or changed the grade). It grades the assets as a ten-year holding, whatever the share price.
- **Numbers in the write-ups**: the prose in `valueCase`, `whyOnList` and `longTermAssets.reason` is written by the research pass, which tends to quote the model value from an earlier draft of its inputs. Before a tranche is published, run `node scripts/facts-sheet.mjs <out dir>` after the build. It writes, for each company with a `valueCase`, the figures the page computes (model value per share, gap, each drug's value, cash, what the market pays for the pipeline), and prints reads that sit oddly with the gap. Check every figure the write-up presents as the model's output against that sheet; figures the text calls adjusted (after overhead, a scenario, another discount rate) are not the model's output. The page's market cap, and what it says the market pays for the pipeline, use basic shares; the model value per share uses diluted shares. On 28 Nov 2026 all 77 write-ups were checked this way and 50 figures were corrected in 35 of them.
- The list at the top of the Value tab is computed in `js/app.js`: researched companies whose assets grade Franchise or Solid and whose price is below the model value or no more than 10% above it (`NEAR`).

### Gap-closing cases (29 Nov 2026)

The companies read as "Cheap for a reason" whose assets grade Solid carry a `gapCase` in their company file: what would close the gap between price and model value, and when. The Value tab opens with them in ranked order, and each company page shows the full case.

- `cause`, `causeType`: the main reason the price is low. `structuralPart`: the part of the discount no dated event will settle (overhead, debt, a partner's share, certain dilution).
- `valueAfterCosts`, `valueAfterCostsBasis`: value per share on the model after overhead, research spending the model does not charge and likely dilution, with the arithmetic. It is the lowest of three estimates and in places includes a cut to an input the skeptics could not support; the basis says so. Most cost charges are before tax, which is cautious in a model that taxes profits at 21%; where a charge is after tax the basis says so.
- `events`: one to four dated events that would settle the cause, in date order, each with `date`, `dateBasis` (company guidance, regulatory date or estimate), `goodOutcome`, `probGoodPct`, `valueIfGood`, `valueIfBad` (per share on the model, after costs) and `settles` (most, part or little of the cause). `decisiveEvent` is the position of the one that matters most.
- `financingBefore`, `dilutionPct`: the money needed before the decisive event. `resolved12Pct`, `resolved24Pct`: the chance that, 12 and 24 months after the case date, the cause has been resolved in the company's favour (a state at that date, so the second can be lower than the first when a later event can undo an earlier one).
- `newsSince`: anything since the research date that changes the case. `objection`: the strongest objection that still stands. `sources`.
- `rank`, `of`, `ranks`, `reasons`: three judges ranked the companies, one on the probability-weighted payoff (`payoff`), one on how soon and how cleanly the question is settled (`timing`) and one on which would be least regretted if the event disappoints (`regret`). `rank` orders the companies by the sum of the three; ties go to the higher 12-month chance.

How they were made: an analyst built each case from the record and current company news; two skeptics challenged it, one on the dates and odds and one on whether a good outcome would close the gap; an editor kept the more cautious figure wherever they differed; the judges ranked from the edited cases only. The odds and values are judgments, not forecasts. A case goes stale when its first event passes: rebuild it then. The tab's odds-weighted figure is computed in `js/app.js` (`gapChained`): the two values of the event that matters most, weighted by its odds, with any earlier event whose bad outcome leaves less than 90% of that event's bad value treated as a gate the case must pass first.

### Pipeline promise and spending (29 Nov 2026)

The asset grade favours approved drugs, so a second cut looks at pipelines. It covers the companies that were priced below the model value on the research date with a quarter or more of their drug value in unapproved drugs. Each carries two fields in its company file, and the Value tab opens with the result.

- `spending`: the spending the drug-by-drug model leaves out. `annualUSDm` is the yearly cash cost at today's run-rate (general and administrative expense, research that belongs to none of the modelled drugs, pre-launch selling cost; not the development cost of modelled drugs, and not costs a marketed drug's margin already covers). `untilYear` is the decimal year to which it is charged, when the company can fund itself (as a rule the lead drug's modelled launch plus two years). `raiseUSDm` is the equity the company will probably have to sell before then. Each has a `...Basis` sentence; `checked` says a skeptic confirmed or corrected the estimate.
- The engine (`js/rnpv.js`, `valueCompany`) turns those three inputs into `spending` on the valuation: the present value of a level yearly flow to `untilYear` at the company's discount rate (before tax), the new shares issued at the share price, and `perShareAfter` = (equity - present value of the spending + the raise) / (shares + new shares). `upsideAfter` is that value against the price. Companies without the inputs have no value after spending.
- `pipelinePromise`: the lead unapproved drug (`assetId`) graded on the evidence in the record. `grade` is Proven in a controlled trial, Strong signal, Early signal or Contested (the Method tab defines each); `evidence`, `vsStandard`, `mechanism`, `path`, `risk` and `provesIt` {event, date} give the reasons; `checked` says a skeptic confirmed or changed the grade.
- The list on the tab is computed in `js/app.js`: candidates priced below the value after spending whose lead drug grades in the top two. A company on it can carry a `gapCase` (above), and `gapCase.pipeline` holds its place in the pipeline ranking (`rank`, `of`, `ranks`, `reasons`), separate from the ranking of the cheap-for-a-reason companies.
- Limits: the grade is read from the record, not from a fresh comparison with competing drugs; the spending estimate is the largest source of error; the candidate set was fixed at the research-date prices.

### Stress test and value after costs (8 Dec 2026)

A gap to the model value can rest on spending the model leaves out or on generous inputs. Two harsher readings test that, and the Value tab shows both beside the gap. The engine works both out (`js/rnpv.js`, `valueCompany`), so they move with prices and with edits on a company page.

- `afterCosts` {basis, perShare, upside}: the value after the spending the model leaves out. It comes from the `spending` inputs when the record has them (basis `spending`, the same figure as `spending.perShareAfter`), and otherwise from the value a gap-closing case arrived at by hand, `gapCase.valueAfterCosts` (basis `gapCase`, fixed at the date of the case). It is null when the record has neither.
- `stress` {perShare, upside, droppedDevelopment, perShareAfterCosts, upsideAfterCosts, ...}: the model on harsher inputs (`STRESS` in the engine). The odds of approval are cut by a third for every drug not yet approved (an approved drug keeps 100%), the commercial value of every drug (sales and milestones) is cut by a quarter, and a drug before Phase 3 counts for nothing, neither value nor development cost. Cash, debt and other assets are unchanged. Each drug's stressed value is `stressRNPV`.
- The stress test after costs applies both, and also takes off `stress.droppedDevelopment`: the development the model sets against the drugs before Phase 3, at the model's own risk weight. The stress test drops those drugs with their cost, and a cost estimate leaves the development of modelled drugs to the model, so without this nothing would charge a cost the company still pays. With `spending` inputs it is (stressed equity - present value of the spending + the raise - dropped development) / (shares + new shares). With a gap-case figure it is the stressed value per share, less the amount per share the case takes off (model value - `valueAfterCosts`), less the dropped development per share. The stress test on its own does not charge it. The reading charges it in full, which is cautious where the margin on a marketed drug already leaves room for it (PGEN, and MDGL and PHAT once their gaps close), by up to three points of the price.
- On the Value tab (`js/app.js`, `viewValue`) the researched list opens on the companies below the model value and can be cut to those still below it after costs or under the stress test. The paragraph above the list counts each and names the companies that pass both, with the margin. A company page shows the four readings under "After costs and under a stress test", with the three spending inputs when the Pipeline promise section does not already show them.
- Cost estimates for companies with drugs on the market. Thirteen companies priced below the model value had no cost estimate: AGIO, INVA, ZVRA, ACAD, URGN, MNKD, PHAT, MDGL, OMER, TARS, HCM, PGEN and ARQT. All of them sell drugs, so the launch-plus-two-years rule above does not fit, and their `spending` blocks were worked out on 8 Dec 2026 as follows.
  - The gap today is the pre-tax profit the model credits at today's sales, less the development it charges in the next twelve months, less the company's operating result at the latest quarter's annual rate. Development is taken as the engine charges it: each drug's remaining cost spread evenly from now to launch (six months for an approved drug), times the engine's risk weight for a drug in Phase 1 or Phase 2.
  - The operating result is the reported one, without the one-off items the quarter's release names and without amortization of rights bought in an acquisition (MNKD, INVA). Amortization of licensed rights stays in (TARS, ARQT, ACAD, ZVRA): it stands in for milestone payments that are in neither the costs nor the model.
  - Stock compensation counts as a cost. The reported cost lines include it, 26 of the 36 estimates checked earlier start from those lines and only four take it out, most of the model's margins were set from reported cost ratios, and the engine adds no shares for awards still to be made. Each basis sentence also gives the figure without it. The definition of `annualUSDm` above calls it a cash cost; on this point the 13 follow what the earlier estimates did, not that wording.
  - The quarter must contain what the model charges. TARS bought Alkeus 26 days before its quarter ended, so Alkeus is left out of both sides: its costs come out of the quarter and the gildeuretinol charge comes out of the model's side.
  - The gap is followed year by year along the model's own sales for marketed and filed drugs. It falls by the gross profit on added sales and rises by the added profit the model credits. It also rises when the model stops charging a drug's development, because the company's cost base is held where it is. There are two cases, the cost base flat and the cost base growing 3% a year, and the estimate is the midpoint of the two present values (the method the ARDX gap case used).
  - It is charged until the gap closes, taking the later of the two cases, or to the end of exclusivity of the largest marketed drug, and for five years at most. `annualUSDm` is the level yearly amount with that present value and `untilYear` is the end of the period.
  - Where the record already states a larger figure for the same costs and the skeptic could support it, the record's figure is used and the rule's figure stays in the basis sentence as a cross-check. That is the case for MDGL, OMER and HCM. ZVRA uses the record's own assumption for selling costs and adds two liabilities ($16.5M) that are in neither the model's debt nor its costs.
  - `raiseUSDm` comes from the record's financing section: $140M for MNKD, $100M for PHAT and none for the rest.
  - PGEN's estimate is zero, because it already earns more than the model credits it with.
- The skeptic check (8 Dec 2026). Four second analysts went through the 13 against the research records and the quarterly filings the records cite, and then confirmed the final blocks. All 13 carry `checked: true`, a `_checkNote` saying what the skeptic checked and what changed, and a `_method` note. The check changed nine estimates and kept four (MDGL, OMER, HCM and PGEN). What it found:
  - The first calculator charged development at the full rate and for all five years. The engine charges early-stage development at a risk weight and stops at launch, so the model charges less than the calculator assumed and the gap is larger (AGIO, ARQT, MNKD, PHAT).
  - TARS's quarter held $26.9M of one-off acquisition costs and only 26 days of Alkeus, against a full year of gildeuretinol in the model. With both corrected its estimate fell from $224M to $152M a year.
  - The records' own figures for ZVRA ($75M) and URGN ($285M) could not be supported: the first is listed in the record as an unresolved estimate and counts costs the margin already covers, the second mixes spending with working capital. Both now use the rule. ACAD moved to the rule as well, because the rule's figure is now the larger one.
  - Smaller input errors: AGIO's cost of sales (4.6% of sales, not 10%), INVA's licence revenue and cost of sales, MNKD's acquisition amortization, ZVRA's early-access revenue, which is ending.
  - One point was raised and then withdrawn. The share count already holds awards granted but not yet vested, and three skeptics sized the part of the stock compensation charge that pays for those a second time ($8M to $27M a year at six of the companies). It does not pay twice: the charge stands for the awards still to be made during the period, which the share count does not hold, and over five years it pays for five yearly rounds of grants and no more. Two of the skeptics were asked to find a flaw in that; both tested it over a five-year period and withdrew their figures. What is left is an assumption, that a company grants about as much as it expenses today.
  - That assumption was tested where the 10-Q has a table of awards granted. At TARS the awards granted in nine months of 2026 were worth about $64M, level with the $63M a year expensed. At ARQT they were worth $101M against $49M a year expensed, so its charge is light: at the grant pace its estimate would be about $219M a year, not $165M. The 10-Qs of INVA and ZVRA, the two companies that pass both tests, have no such table. INVA's stock compensation expense was up 58% on a year earlier and ZVRA's was level; the sentences that say so were added to those two texts after their skeptics had signed off.
  - Whether stock compensation is a cost was settled during the check. It was first taken out, on the reading that `annualUSDm` is a cash cost; two skeptics objected, the count of the earlier estimates bore them out, and the record figures for MDGL and OMER hold only with it counted.
- Result on the 25 Nov 2026 prices: 59 researched companies are below the model value, 31 stay below it after costs, 13 stay below it under the stress test, and 2 pass both: INVA by 8% and ZVRA by under 1%. AGIO, which passed both by 1% before the check, is now 28% short: its estimate rose from $166M to $253M a year once development was charged as the engine charges it, and the stress test after costs now also takes off the $219M of development on its three early drugs. ZVRA, which missed by 3% on the first version, now passes because its estimate fell from $18.5M to $14M a year. Margins under 10% are inside the error of a cost estimate. ZVRA passes by 2% with its cost base flat and misses by 1% with costs growing 3% a year. Without stock compensation INVA passes by 11% and ZVRA by 6%, and AGIO is 14% short.
- Limits.
  - The spending is charged before tax, as in the pipeline cut, which overstates it for a company that pays tax.
  - Stock compensation is charged at today's expense, as a stand-in for the awards still to be made; those already granted are in the share count. Where a company will grant more than it expenses today the charge is too low, as at ARQT, and where less, too high. Only two of the 13 could be tested on this. At twice the Q3 rate of stock compensation INVA would pass both tests by 4%, not 8%, and ZVRA would miss by 7%.
  - For these 13 the estimate assumes the company's cost base does not fall when a development programme ends or fails, so it includes the part of a modelled drug's development that the model does not charge. The pipeline estimates leave all development of modelled drugs to the model, so the 13 are held to a harder standard on that point.
  - The rule assumes sales grow as the model has them and costs grow by 3% a year at most; a fast-growing launch usually spends more, which is why a record's own larger figure is kept.
  - One quarter's annual rate can mislead. Q3 2026 was the dearest quarter of the year for URGN, ACAD's selling and research costs were at their lowest of the year, and guidance points to much higher costs at TARS in Q4.
  - The five-year limit leaves out a gap that is still open after it (AGIO, MNKD and ARQT in both cases; TARS, URGN and ZVRA with costs growing). ACAD's and INVA's charges stop sooner, at the end of the lead product's exclusivity, with the gap still open.
  - The charge stops when the gap first closes, so a gap that reopens later inside the five years is left out (URGN with the cost base flat, about $3M at the midpoint).
  - The stress test after costs reuses a cost estimate worked out on the model's own sales. On lower sales the gaps would be wider.
  - A gap-case figure is fixed at the date of the case and in places already includes cuts to inputs, so the stress test on top of it counts some cuts twice.
  - The stress factors are round numbers, not estimates. The Excel export does not carry these two readings.

## Best-in-class screen

Each `data/src/bic/<id>.json` records, for one class: the drug to beat and its weak point, any head-to-head trials, 1 to 5 scores (efficacy, safety, convenience, evidence), and for each tracked drug a status, an evidence grade and the event that would prove or disprove it.

- Status: Best in class (proven), Leading candidate, Possible candidate, Not a candidate, Too early to tell.
- Evidence grade: Head-to-head trial, Indirect comparison, Cross-trial comparison, Mechanism only, No comparative data.

The build will not let a strong status stand on weak evidence: "proven" or "leading" with no comparative data is downgraded to "Possible candidate" and reported as a warning.

## Best-in-class watch

The watch tab has no data of its own. `js/app.js` computes it when the page loads from each class record: the `metrics` in `data/src/categories/<id>.json`, the class table (`drugs`) and the `drugToBeat` in `data/src/bic/<id>.json`.

- For each metric where the drug to beat has a number, every unapproved drug in the class table (Filed, Phase 3, Phase 2, Phase 1, Preclinical) with a number on the same metric is compared with it: (value - benchmark) / |benchmark|, with the sign turned when lower is better. More than 15% better is "ahead", within 15% either way is "in line", more than 15% worse is "behind". A benchmark of zero is skipped.
- A drug is flagged when it is ahead or in line on at least one metric. Its "behind" metrics stay on the row.
- Tolerability and convenience metrics are recognised by name (`WATCH_TOL` in `js/app.js`: discontinuations, adverse events, infusions per year and the like, lower is better). A drug that matches only on one of these is still flagged, but its row says so and it sorts last in its stage group; the rest sort by their best efficacy result. A new safety metric with other wording needs adding to that pattern.
- The row also says when the drug to beat is unapproved or its number comes from a discontinued programme (the status of its class-table row), and when a Phase 3 or filed drug is flagged on a number whose `note` names Phase 1 or Phase 2. Tracker read labels each status with its indication when the screen grades a drug more than once.
- Drug names are matched between the three records by the whole name, then the name without its parentheses, then the brand, then the first word when it points at one drug. A metric value is only compared when its `drug` matches a row of the class table, so use the same name in both.
- To get a class onto the watch, give the drug to beat a value on at least one metric. The numbers come from separate trials: write the trial and its size in the value's `note` and the limits in the metric's `caveat`, because the tab shows both.

### Phase 2 sweep

The class comparisons were built around approved drugs and the late-stage pipeline, so on their own they hold few early drugs. The sweep (first run 27 Nov 2026) searched each class that has a drug to beat for Phase 2 and earlier drugs, from any sponsor, with a reported number on the same headline measures. One analyst pass per class on a lighter research model, then a second analyst who opened the source for every number and removed what could not be confirmed. What it leaves in a class record:

- New rows in `drugs` and new entries in a metric's `values`, each marked `"_phase2Sweep": true`. The build passes the mark on as `sweep`, and the watch tab and the class page show it.
- A top-level `_phase2Sweep` object: `date`, `checked` (a second check ran), `added` (drug names), `valuesAdded`, `newMetric` (a benchmark measure the class did not have), `benchmarkOnly` (a benchmark with no drug to compare on it, kept as text), `notComparable` (early drugs found with results but no like-for-like number, with the reason; the second check covered the numbers added, not this list), `dropped` (removed at the second check) and `notes`.

A value was taken only when it is the same measure as the metric it is filed under, in the same unit and direction; dose, timepoint, population and trial size may differ and are written in the `note`. A number on a tolerability or dosing measure was taken only for a drug that also has an efficacy number on a measure where the drug to beat has one, so the sweep adds no flags that rest on tolerability alone unless efficacy is on the row too. Each added value keeps a short `note` for the table and the chart, and the analyst's full account of the trial in `valuesAdded[].detail`, shown on the class page. Remove the mark from a row or value once it has been researched to the depth of the rest of the class.

A third check followed on the same day: three independent skeptics per flag that rested on a sweep number (the number itself, whether the comparison is fair, what has happened to the programme since). The rules applied to their findings, which a later sweep should keep:

- A figure measured at a different point in time from the measure it would be filed under is not filed when the measure builds up or fades with time (walk distance or lung function lost against placebo, a depression score a week after dosing). It goes to `notComparable` with the number in the reason.
- A post hoc or off-treatment variant of an on-treatment measure is not filed.
- A median survival time from fewer than 20 patients is not filed.
- The best of several doses is not filed when the trial missed its primary endpoint and shows no dose-response.
- A programme that is shelved or dormant in the disease is not added to the class table.
- A measure's `caveat` is rewritten when sweep numbers make it untrue (for example a caveat that said Phase 2 results were left out).

## New mechanisms

The **New mechanisms** tab (`#/mechanisms`) ranks the tracked drugs that work in a way no approved medicine does, by how interesting the mechanism is. It is a judgment about the science, kept apart from the valuation: nothing in it feeds an rNPV.

- **What is listed.** A tracked drug that is not yet approved and fits one of four kinds: `medicine` (a new kind of medicine: none of its type is approved), `target` (no approved medicine acts on the target), `way` (a known target hit in a way no approved medicine hits it: destroying a protein that others only block, one subtype or one mutant form, switching on what others switch off) and `use` (a mechanism approved elsewhere, with nothing of its kind approved in this disease). Follow-on drugs in an approved class, new formulations, new ways of delivering an approved mechanism in the same disease and drugs with an undisclosed target are left out.
- **The file.** `data/src/mechanisms.json` holds `asOf`, the four `weights` (they must add up to 100) and one entry per drug: `id`, `ticker`, `assets` (the tracker's asset ids, lead use first: the row shows the lead's mechanism, stage and odds, and adds up the values), `kind`, `proof` (`none`, `engagement`, `signal`, `pivotal`: how far the mechanism has been tested in people, whatever the result), `basis` (what the Biology judgment mainly rests on: `cause`, `genetics`, `class`, `result`, `animal`, `hypothesis`), `hurdle` (`delivery`, `safety`, `effect`, `durability`, `proof`, `selectivity`, `competition`, `practical`) and `scores` (`biology`, `novelty`, `prize`, `doable`, whole numbers from 1 to 5). The plain-language wording of every label is at the top of the view in `js/app.js` (`MECH_KIND`, `MECH_PROOF`, `MECH_BASIS`, `MECH_HURDLE`).
- **The score** is worked out in the page: the weighted sum of the four judgments, scaled so that four fives make 100 and four ones make 20. The odds of approval, the value if approved and the rNPV on each row are read from the company models, so they move with the daily updates and with edits made on a company page.
- **The build** (`scripts/build-data.mjs`) checks the file and writes `data/mechanisms.js`. A label outside the lists, a score outside 1 to 5, weights that do not add up to 100 or a drug listed twice is an error. A drug or company that has left the tracker is dropped with a warning, and the page hides a drug once its stage is Approved, so the daily job never has to touch this file and cannot be stopped by it.
- **Rescoring is by hand**: edit the file and run `node scripts/build-data.mjs --strict`. The judgments were first made on 6 Dec 2026, by the research model from the tracker's records and its general knowledge of the biology. 32 of the labels were then checked against approvals and trial results found by search, and 15 entries were changed, some of them to keep the labels consistent with each other. On 7 Dec 2026, 15 drugs were added: 13 at the seven companies researched that day (ALLO, AGEN, RIGL, CGEM, ORIC, BNTC, GLUE), and LB2501 (LEGN) and IMC-P115C (IMCR). A second pass checked the kind and the level of proof of each against the tracker's records and against approvals found by search, and changed none. Zipalertinib (CGEM) and enozertinib (ORIC) are left out as follow-on drugs in an approved class. There is no written case for each drug, and the list covers the tracked companies only.

### Registry scan (ClinicalTrials.gov)

The **Registry scan** view of the same tab (`#/mechanisms/registry`) looks for new mechanisms outside the tracker, from one source: the registry's own records. Nothing in it is a judgment and nothing in it feeds an rNPV.

- **Run it.** `node scripts/registry-scan.mjs`, then `node scripts/build-data.mjs --strict`. The scan needs network access to `clinicaltrials.gov` (public data, no key; it sends nothing about this project) and takes a few minutes: one pull of about 12,000 trials, then two short questions for each target it has not asked about in the last four weeks. `--save-raw <dir>` keeps the pulled pages, `--raw <dir>` classifies saved pages instead of pulling, `--offline` (with `--raw`) asks nothing: it works the last scan out again from the cached answers, under that scan's date, and lists no drug it has no cached answer for. `--prune` also drops cached answers the run did not use. It exits non-zero and writes nothing if the registry cannot be read. There is no schedule: it runs when someone runs it.
- **What it does.** (1) Pulls every active, company-sponsored Phase 1 to 3 trial of a drug, biological or genetic intervention. (2) Takes as the drug under test each intervention given in an experimental arm that is not a placebo, a standard treatment or a background drug (one that four or more sponsors give, or that two or more give and the registry lists among its indexed substances), and groups trials of one drug by sponsor and name. (3) Reads what the records say the drug acts on and what kind of medicine it is, by the pattern rules in `scripts/registry-rules.mjs`. (4) Asks the registry, for each target and each kind, how many interventional trials name it, when the first was posted and how many are Phase 3 or 4. (5) Lists a drug when no Phase 3 or 4 trial names its target or kind, when only its own sponsor's does, or when one or two by other sponsors do; the page calls the first two cases new and the third nearly new. (6) Looks each listed drug up by name and drops one the registry shows as marketed (a Phase 4 trial, or an expanded-access record marked approved for marketing).
- **The score** is arithmetic on the registry counts: 50, 45 or 30 for the three cases, plus 20 where the target first appeared within three years (10 within six) and 10 where five trials or fewer name it (5 for fifteen or fewer). A target known only by a spelled-out name gets neither addition; a target read from a bare label loses 5; the kind of medicine is scored the same way and a quarter of the smaller figure is added to the larger. It orders the list and means nothing more.
- **Files.** `scripts/registry-scan.mjs` (the run), `scripts/registry-programs.mjs` (trials into one record per drug), `scripts/registry-rules.mjs` (the reading rules). `data/src/registry.json` is the result: the list, the counts and a log of what joined the list, moved up a phase or left it since the scan before. A drug that comes back under another name or lead sponsor is recognised by a shared trial and the same reading, and is not logged as new. `data/src/registry-cache.json` holds the registry's answers so a later scan asks only what is stale. `data/src/registry-notes.json` holds the hand corrections (below). `data/src/registry-sponsors.json` is optional: `{ "also": { "TICKER": ["a sponsor name the registry uses"] }, "not": ["a sponsor name"] }`, for a sponsor the build fails to match to a company or matches wrongly.
- **The build** trims the result to `data/registry.js` and marks each sponsor that is a tracked company or on the first-pass list, matching by name with the company words taken off. A missing result gives an empty view; an unreadable one gives an empty view and a warning. Neither is an error, so the scan can never stop a daily build.
- **Hand corrections** (`data/src/registry-notes.json`). `notTargets`: readings left out, each with its reason: the reading is wrong, or a medicine with the same target and action is already marketed. `sameTarget`: names for one target that the records do not pair themselves. `notDrugs`: drugs left out by name. These come from the reviewer's memory, not from a source: check an entry before relying on it and delete any that is wrong. After editing, run the scan again (`--raw` with saved pages is enough).
- **Limits.** About five drugs in six state no target the scan can read. A target that older Phase 3 records worded differently, or did not name, looks newer than it is. The registry does not record approvals, so a recently approved medicine can be listed until it is added to the corrections. Patterns misread some sentences; each row quotes the sentence it was read from. Trials registered only elsewhere are not seen.

## Model in brief

For each drug and indication: sales ramp along an S-curve from launch to peak, hold to loss of exclusivity, then erode by modality. Profit is sales times the company's margin (ramping over the first three launch years), taxed at 21% and discounted at mid-year. rNPV is the probability of FDA approval times the present value of profits and partner milestones, less risk-weighted remaining development cost. Company value is the sum of drug rNPVs plus cash, less debt, per diluted share. Discount rates: 9% for profitable commercial companies, 10.5% for commercial-stage, 12% for clinical-stage. The full description is on the Method tab.
