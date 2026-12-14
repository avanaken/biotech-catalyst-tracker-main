# Forecast history

Each dated file in `data/src/forecasts/` stores the tracker defaults at the time the capture ran in New York. The quote carries its own market date. A decimal such as 75 in the approval or next column means 75%. Prices and company values are USD per share. Sales, development costs and program rNPV are USD millions. The site does not reconstruct old forecasts from today's inputs. Personal edits and the independent company scenarios are outside this series.

After the daily company data has been reviewed and rebuilt, run these commands from the project root.

```sh
node scripts/build-forecasts.mjs --capture
node scripts/build-forecasts.mjs --check
```

Include the newly created dated file and `data/forecasts.js` in the normal reviewed publication. Never edit or replace archived forecasts. The command uses the current clock, refuses future quotes and creates at most one nonempty file per New York day. It records changed programs and the first observations inside seven days and one day before fixed or guided events. A quote change by itself does not repeat every program. The first capture covers unapproved indications. Future snapshots contain changes only. Calendar windows already open at observation, estimated dates and unclear outcomes are excluded from scoring. A guided quarter starts at the beginning of the quarter even if the calendar lists a later placeholder. A rescheduling retains the same unresolved program and event type key. Adjudicate the old event before recording a different same-type question for that indication.

## Recording a result

Use the original archived wording and the first public disclosure date. Check the primary evidence directly. Append an object to the array in `data/src/forecasts/outcomes.json`, then run the build command **without** `--capture`, followed by `--check`. The example below is illustrative only.

```json
{
  "kind": "event",
  "key": "EXAMPLE/test-program/Phase 3 readout/2030-01-10",
  "date": "2030-01-10",
  "outcome": "yes",
  "source": "https://example.org/primary-results",
  "note": "The reported primary endpoint met the prespecified threshold for the full study population."
}
```

- For `event`, copy the exact `eventId`. Use `yes` or `no` only after confirming the original success criterion. A delay alone leaves the result pending unless timing is explicitly part of the question. Registry estimates and elapsed dates never generate outcomes.
- For `approval`, the key is `ticker/assetId`. Success means actual approval in the exact modeled indication. Failure requires definitive abandonment or a final negative regulatory resolution with no path continuing. A trial miss, postponed decision, filing acceptance, temporary rejection or price decline cannot alone resolve eventual approval.
- Leave unresolved questions out. Use `void` with a source and explanation for an unscoreable or withdrawn question. If the event was already known at capture, exclude it. Allow only one outcome per key and horizon. Local annotations cannot supersede a published resolution.

Score only the latest eligible forecast strictly before the disclosure day. Keep event and approval outcomes separate. The Brier score is the mean squared difference between forecast probability on a 0–1 scale and the binary outcome. Lower is better. Bias equals mean forecast minus observed frequency in percentage points. Frequency bins include their lower boundary and the top bin includes 100%. With no resolved cases, accuracy is undefined. A selected subset of events may not represent the entire pipeline. Share price changes reflect other developments as well and are reported separately.

## Valuation checks

The same capture command records all issuers, including those with only commercial products. Stage the new file in `data/src/forecasts/values/` alongside the other dated records. A second same-day run leaves an existing baseline intact. The compact array for each ticker records the price date, closing price, tracker value before costs, dynamic after-cost value, and independent bear, base and bull estimates in that order. Missing estimates are null. Indication snapshots retain their own timestamps. The independent scenarios remain separate from approval forecasts.

Choose the capture date and a 30, 90 or 365 calendar day horizon on the Valuation checks screen. The first recorded close from the target date through seven days later is the benchmark. A missed window stays missing. The gap is the saved valuation less that close divided by the initial close, as a percentage. Review stock splits, acquisitions, dividends, missing observations and the size of each cohort. A difference from a market price alone cannot establish which valuation assumption was wrong.
