#!/usr/bin/env python3
"""Export the tracker's research to an Excel workbook.

  node scripts/build-data.mjs --export /tmp/biotech-export.json
  python3 scripts/export_excel.py /tmp/biotech-export.json exports/biotech-catalyst-tracker.xlsx

Needs the XlsxWriter package (pip install xlsxwriter).

Sheets: Companies (every researched company, bench included), Pipeline (one row per drug
and indication), Catalysts, Sources, Notes. Valuation cells are live formulas: change a
blue input (price, shares, cash, peak sales, probability of approval) and the rNPV, the
per-share value and the gap to the share price recalculate. Each formula is also written
with its computed value, so viewers that do not recalculate still show the numbers.
"""
import datetime
import json
import sys

import xlsxwriter
from xlsxwriter.utility import xl_col_to_name

snap = json.load(open(sys.argv[1]))
out_path = sys.argv[2]
meta = snap.get("meta", {})
companies = snap["companies"]
cat_names = {k["id"]: k["name"] for k in snap.get("categories", [])}
cat_by = {k["id"]: k for k in snap.get("categories", [])}
AS_OF = meta.get("asOf", "")
PRICE_DATE = meta.get("priceDate", AS_OF)

wb = xlsxwriter.Workbook(out_path, {"default_format_properties": {"font_name": "Arial", "font_size": 10}})
BLUE, GREEN, BLACK = "#0000FF", "#008000", "#000000"


def fmt(color=BLACK, num=None, bold=False, **kw):
    d = {"font_name": "Arial", "font_size": 10, "font_color": color, "valign": "top"}
    if num:
        d["num_format"] = num
    if bold:
        d["bold"] = True
    d.update(kw)
    return wb.add_format(d)


USD0 = "$#,##0;($#,##0);-"
USD2 = "$#,##0.00;($#,##0.00);-"
PCT = "0%;-0%;-"
DELTA = "+0%;-0%;0%"
NUM1 = "#,##0.0;(#,##0.0);-"
F = {
    "title": fmt(bold=True, font_size=14),
    "sub": fmt(color="#555555"),
    "head": fmt(bold=True, bg_color="#E7EAEE", bottom=1, text_wrap=True, valign="vcenter"),
    "text": fmt(),
    "bold": fmt(bold=True),
    "in_usd0": fmt(BLUE, USD0), "in_usd2": fmt(BLUE, USD2), "in_pct": fmt(BLUE, PCT), "in_num1": fmt(BLUE, NUM1),
    "in_year": fmt(BLUE, "0.0"), "in_fac": fmt(BLUE, "0.000"),
    "f_usd0": fmt(BLACK, USD0), "f_usd2": fmt(BLACK, USD2), "f_delta": fmt(BLACK, DELTA), "f_num2": fmt(BLACK, "0.00"),
    "l_usd0": fmt(GREEN, USD0), "l_usd2": fmt(GREEN, USD2), "l_int": fmt(GREEN, "0"),
    "date": fmt(num="d mmm yyyy", align="left"),
    "pct": fmt(num=PCT),
    "link": fmt(color="#1F4E9C", underline=1),
    "wrap": fmt(text_wrap=True),
}

PROFILE = {"profitable_commercial": "Profitable commercial", "commercial_stage": "Commercial-stage", "clinical_stage": "Clinical-stage"}


def num(x, d=0.0):
    return float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) else d


def as_date(s):
    try:
        return datetime.datetime.strptime(str(s)[:10], "%Y-%m-%d")
    except Exception:
        return None


def dev_weight(stage, loa):
    if stage == "Phase 2":
        return 0.35 + 0.65 * min(1.0, loa / 0.5)
    if stage in ("Phase 1", "Preclinical"):
        return 0.15 + 0.85 * min(1.0, loa / 0.4)
    return 1.0


def col(i):
    return xl_col_to_name(i)


HEAD_ROW = 3          # zero-based row of the header (Excel row 4)
FIRST = HEAD_ROW + 1  # first data row (Excel row 5)

# ---------------------------------------------------------------- rows
pipe_rows, cat_rows, src_rows = [], [], []
for c in companies:
    lst = ("Tracked" if c.get("rank") else "Value screen" if c.get("list") == "value" else "Bench")
    for a in c.get("assets", []):
        mv = c["model"]["assets"].get(a["id"], {})
        peak = num(a.get("peakSalesUSDm"))
        approved = a.get("stage") == "Approved"
        loa = 1.0 if approved else num(a["pos"].get("approvalPct")) / 100.0
        pnext = 1.0 if approved else num(a["pos"].get("nextCatalystPct")) / 100.0
        factor = num(mv.get("pvCommercial")) / peak if peak else 0.0
        ms, dev = num(mv.get("pvMilestones")), num(mv.get("pvDevCost"))
        w = dev_weight(a.get("stage"), loa)
        if_approved = peak * factor + ms
        rnpv = loa * if_approved - w * dev
        if abs(rnpv - num(mv.get("rNPV"))) > 0.01:  # the sheet's arithmetic must reproduce the model
            raise SystemExit(f"rNPV mismatch for {c['ticker']} {a['id']}: sheet {rnpv:.3f} vs model {num(mv.get('rNPV')):.3f}")
        pipe_rows.append(dict(c=c, a=a, lst=lst, peak=peak, factor=factor, ms=ms, dev=dev, loa=loa, pnext=pnext, w=w, if_approved=if_approved, rnpv=rnpv))
    for k in c.get("catalysts", []):
        a = next((x for x in c.get("assets", []) if x["id"] == k.get("assetId")), None)
        cat_rows.append(dict(c=c, k=k, a=a, lst=lst))
    for s in c.get("sources", []):
        src_rows.append(dict(c=c, s=s))
cat_rows.sort(key=lambda r: (r["k"].get("date") or "9999", r["c"]["ticker"]))
P_LAST = FIRST + len(pipe_rows) - 1   # zero-based last data rows
K_LAST = FIRST + len(cat_rows) - 1
C_LAST = FIRST + len(companies) - 1


def rng(sheet, c, last):  # absolute bounded range on another sheet
    return f"{sheet}!${col(c)}${FIRST + 1}:${col(c)}${last + 1}"


# ---------------------------------------------------------------- Companies
ws = wb.add_worksheet("Companies")
ws.write(0, 0, f"Biotech catalyst tracker: {len(companies)} researched companies", F["title"])
ws.write(1, 0, f"Research as of {AS_OF}. Prices at the {PRICE_DATE} close. Blue = input you can change, black = formula, green = formula that reads another sheet. USD millions unless stated. See the Notes sheet.", F["sub"])
C_HEAD = ["List", "Rank", "Ticker", "Company", "Therapeutic focus", "Stage of company", "Share price ($)", "Basic shares (M)", "Diluted shares (M)",
          "Market cap ($M)", "Cash and investments ($M)", "Debt ($M)", "Other assets ($M)", "Enterprise value ($M)", "Pipeline rNPV ($M)", "Equity value ($M)",
          "rNPV per share ($)", "rNPV vs price", "Street mean target ($)", "Street target vs price", "Discount rate", "Largest asset by rNPV",
          "Next major catalyst: date", "Next major catalyst", "P(success)", "High-importance catalysts ahead", "Fact-checked by second analyst", "Why it is on the list"]
for i, t in enumerate(C_HEAD):
    ws.write(HEAD_ROW, i, t, F["head"])
ws.set_row(HEAD_ROW, 42)
PI = {"ticker": 0, "peak": 8, "factor": 12, "ms": 13, "ifapp": 14, "pnext": 15, "loa": 16, "dev": 17, "w": 18, "rnpv": 19, "ps": 20, "stage": 5}
KI = {"ticker": 0, "importance": 8}
for i, c in enumerate(companies):
    r = FIRST + i
    x = r + 1  # Excel row number
    m = c["market"]
    mine = [p for p in pipe_rows if p["c"] is c]
    price, basic, dil = num(m.get("price")), num(m.get("sharesBasicM")), num(m.get("sharesDilutedM"))
    cash, debt, other = num(m.get("cashUSDm")), num(m.get("debtUSDm")), num(c["valuation"].get("otherAssetsUSDm"))
    mcap = price * basic
    pipeline = sum(p["rnpv"] for p in mine)
    equity = pipeline + cash - debt + other
    per_share = equity / dil if dil else ""
    target = num(m.get("consensusPriceTargetUSD"))
    lead = max(mine, key=lambda p: p["rnpv"]) if mine else None
    ups = [k for k in c.get("catalysts", []) if (k.get("windowEnd") or k.get("date") or "") >= AS_OF]
    highs = sorted([k for k in ups if k.get("importance") == "high"], key=lambda k: k.get("date") or "9999")
    meds = sorted([k for k in ups if k.get("importance") == "medium"], key=lambda k: k.get("date") or "9999")
    nxt = (highs or meds or [None])[0]
    ws.write(r, 0, ("Tracked" if c.get("rank") else "Value screen" if c.get("list") == "value" else "Bench"), F["text"])
    if c.get("rank"):
        ws.write_number(r, 1, c["rank"], F["text"])
    ws.write(r, 2, c["ticker"], F["bold"])
    ws.write(r, 3, c["name"], F["text"])
    ws.write(r, 4, "; ".join(c.get("therapeuticAreas", [])[:3]), F["text"])
    ws.write(r, 5, PROFILE.get(c.get("profile"), c.get("profile", "")), F["text"])
    ws.write_number(r, 6, price, F["in_usd2"])
    ws.write_number(r, 7, basic, F["in_num1"])
    ws.write_number(r, 8, dil, F["in_num1"])
    ws.write_formula(r, 9, f"=G{x}*H{x}", F["f_usd0"], mcap)
    ws.write_number(r, 10, cash, F["in_usd0"])
    ws.write_number(r, 11, debt, F["in_usd0"])
    ws.write_number(r, 12, other, F["in_usd0"])
    ws.write_formula(r, 13, f"=J{x}-K{x}+L{x}", F["f_usd0"], mcap - cash + debt)
    ws.write_formula(r, 14, f"=SUMIFS({rng('Pipeline', PI['rnpv'], P_LAST)},{rng('Pipeline', PI['ticker'], P_LAST)},C{x})", F["l_usd0"], pipeline)
    ws.write_formula(r, 15, f"=O{x}+K{x}-L{x}+M{x}", F["f_usd0"], equity)
    ws.write_formula(r, 16, f'=IF(I{x}>0,P{x}/I{x},"")', F["f_usd2"], per_share)
    ws.write_formula(r, 17, f'=IF(G{x}>0,Q{x}/G{x}-1,"")', F["f_delta"], (per_share / price - 1) if (price and per_share != "") else "")
    if target > 0:
        ws.write_number(r, 18, target, F["in_usd2"])
    ws.write_formula(r, 19, f'=IF(AND(G{x}>0,S{x}>0),S{x}/G{x}-1,"")', F["f_delta"], (target / price - 1) if (price and target > 0) else "")
    ws.write_number(r, 20, num(c["model"].get("discountRate")), F["in_pct"])
    ws.write(r, 21, f"{lead['a']['drug']}: {lead['a']['indication']}" if lead else "", F["text"])
    if nxt:
        d = as_date(nxt.get("date"))
        if d:
            ws.write_datetime(r, 22, d, F["date"])
        ws.write(r, 23, f"{nxt.get('dateLabel') or nxt.get('date')}: {nxt.get('event')}", F["text"])
        if isinstance(nxt.get("posPct"), (int, float)):
            ws.write_number(r, 24, nxt["posPct"] / 100.0, F["pct"])
    ws.write_formula(r, 25, f'=COUNTIFS({rng("Catalysts", KI["ticker"], K_LAST)},C{x},{rng("Catalysts", KI["importance"], K_LAST)},"high")', F["l_int"], len(highs))
    ws.write(r, 26, {True: "Yes", False: "No (single-pass research)"}.get(c.get("factChecked"), ""), F["text"])
    ws.write(r, 27, c.get("whyOnList", ""), F["text"])
for a, b, w in [(0, 0, 8), (1, 1, 6), (2, 2, 8), (3, 3, 30), (4, 4, 34), (5, 5, 19), (6, 20, 13), (21, 21, 40), (22, 22, 14), (23, 23, 60), (24, 26, 13), (27, 27, 90)]:
    ws.set_column(a, b, w)
ws.freeze_panes(FIRST, 4)
ws.autofilter(HEAD_ROW, 0, C_LAST, len(C_HEAD) - 1)
ws.write_comment(HEAD_ROW, 14, "Sum of the rNPV column on the Pipeline sheet for this ticker.")
ws.write_comment(HEAD_ROW, 16, "Equity value divided by diluted shares. A model output from the inputs in blue, not a price target.")
ws.write_comment(HEAD_ROW, 18, "Mean analyst price target as quoted on stockanalysis.com or similar pages in late November 2026.")
ws.write_comment(HEAD_ROW, 20, "Rate used to compute the present values on the Pipeline sheet: 9% profitable commercial, 10.5% commercial-stage, 12% clinical-stage. Changing it here does not re-discount the Pipeline sheet; use the app for that.")

# ---------------------------------------------------------------- Pipeline
wp = wb.add_worksheet("Pipeline")
wp.write(0, 0, f"Pipeline: {len(pipe_rows)} drug programs and their risk-adjusted value", F["title"])
wp.write(1, 0, "rNPV = P(FDA approval) x value if approved - development risk weight x remaining development cost. Blue = input, black = formula, green = formula that reads another sheet. USD millions unless stated.", F["sub"])
P_HEAD = ["Ticker", "Company", "List", "Drug", "Indication", "Stage", "Modality", "Therapeutic class", "Peak sales ($M)", "Net margin", "Launch year",
          "Exclusivity ends (year)", "PV of profit per $1 of peak sales", "PV of partner milestones ($M)", "Value if approved ($M)", "P(next catalyst)",
          "P(FDA approval)", "PV of remaining development cost ($M)", "Development risk weight", "rNPV ($M)", "rNPV per share ($)", "Next catalyst", "Standing in class", "Best-in-class screen", "Evidence behind it", "What would prove it"]
for i, t in enumerate(P_HEAD):
    wp.write(HEAD_ROW, i, t, F["head"])
wp.set_row(HEAD_ROW, 42)
for i, p in enumerate(pipe_rows):
    r = FIRST + i
    x = r + 1
    c, a = p["c"], p["a"]
    dil = num(c["market"].get("sharesDilutedM"))
    wp.write(r, 0, c["ticker"], F["bold"])
    wp.write(r, 1, c["name"], F["text"])
    wp.write(r, 2, p["lst"], F["text"])
    wp.write(r, 3, a.get("drug", ""), F["text"])
    wp.write(r, 4, a.get("indication", ""), F["text"])
    wp.write(r, 5, a.get("stage", ""), F["text"])
    wp.write(r, 6, a.get("modality", ""), F["text"])
    wp.write(r, 7, cat_names.get(a.get("categoryId"), a.get("categoryName", "")), F["text"])
    wp.write_number(r, 8, p["peak"], F["in_usd0"])
    wp.write_number(r, 9, num(a["econ"].get("netMarginPct")) / 100.0, F["in_pct"])
    wp.write_number(r, 10, num(a.get("launchYear")), F["in_year"])
    wp.write_number(r, 11, num(a.get("loeYear")), F["in_year"])
    wp.write_number(r, 12, p["factor"], F["in_fac"])
    wp.write_number(r, 13, p["ms"], F["in_usd0"])
    wp.write_formula(r, 14, f"=I{x}*M{x}+N{x}", F["f_usd0"], p["if_approved"])
    wp.write_number(r, 15, p["pnext"], F["in_pct"])
    wp.write_number(r, 16, p["loa"], F["in_pct"])
    wp.write_number(r, 17, p["dev"], F["in_usd0"])
    wp.write_formula(r, 18, f'=IF(F{x}="Phase 2",0.35+0.65*MIN(1,Q{x}/0.5),IF(OR(F{x}="Phase 1",F{x}="Preclinical"),0.15+0.85*MIN(1,Q{x}/0.4),1))', F["f_num2"], p["w"])
    wp.write_formula(r, 19, f"=Q{x}*O{x}-S{x}*R{x}", F["f_usd0"], p["rnpv"])
    wp.write_formula(r, 20, f'=IFERROR(T{x}/INDEX({rng("Companies", 8, C_LAST)},MATCH(A{x},{rng("Companies", 2, C_LAST)},0)),"")', F["l_usd2"], (p["rnpv"] / dil) if dil else "")
    wp.write(r, 21, a.get("nextCatalyst", ""), F["text"])
    kcat = cat_by.get(a.get("categoryId")) or {}
    st = next((t for t in kcat.get("trackedAssessments", []) if t.get("ticker") == c["ticker"] and t.get("assetId") == a["id"]), None)
    bc = next((t for t in (kcat.get("bic") or {}).get("candidates", []) if t.get("ticker") == c["ticker"] and t.get("assetId") == a["id"]), None)
    wp.write(r, 22, st.get("verdict", "") if st else "", F["text"])
    wp.write(r, 23, bc.get("status", "") if bc else "", F["text"])
    wp.write(r, 24, bc.get("evidenceGrade", "") if bc else "", F["text"])
    wp.write(r, 25, (bc.get("proofEvent", "") + (" (" + bc["proofDateLabel"] + ")" if bc.get("proofDateLabel") else "")) if bc else "", F["text"])
for a_, b_, w in [(0, 0, 8), (1, 1, 26), (2, 2, 8), (3, 3, 26), (4, 4, 44), (5, 5, 11), (6, 6, 18), (7, 7, 40), (8, 20, 13), (21, 21, 70), (22, 24, 24), (25, 25, 70)]:
    wp.set_column(a_, b_, w)
wp.freeze_panes(FIRST, 4)
wp.autofilter(HEAD_ROW, 0, P_LAST, len(P_HEAD) - 1)
wp.write_comment(HEAD_ROW, 8, "Worldwide end-market sales in the peak year, before probability weighting. Research estimate; the basis for each is on the company page in the app.")
wp.write_comment(HEAD_ROW, 9, "The company's pre-tax profit as a share of end-market sales (the royalty rate when a partner sells the drug). Already inside the PV factor; shown for reference.")
wp.write_comment(HEAD_ROW, 12, "Model output (js/rnpv.js): present value of after-tax profit over the drug's life per $1 of peak sales, at the company's discount rate. Editing peak sales re-prices the drug in proportion, which is approximate for drugs already on the market.")
wp.write_comment(HEAD_ROW, 17, "Model output: present value of the company's remaining development spend to first approval.")
wp.write_comment(HEAD_ROW, 18, "Late-stage spend is treated as committed (1.0). Phase 2 = 0.35 + 0.65 x min(1, P/50%). Phase 1 and preclinical = 0.15 + 0.85 x min(1, P/40%).")

# ---------------------------------------------------------------- Catalysts
wk = wb.add_worksheet("Catalysts")
wk.write(0, 0, f"Catalyst calendar: {len(cat_rows)} dated events through {meta.get('windowEnd', '')}", F["title"])
wk.write(1, 0, "Dates follow each company's latest guidance at the research date and move often. Date = best single estimate; window end = last day of the guided window.", F["sub"])
K_HEAD = ["Ticker", "Company", "Date (best estimate)", "Window end", "Timing as guided", "Event", "Drug", "Type", "Importance", "P(success)", "Timing certainty", "What a win looks like", "Source", "List"]
for i, t in enumerate(K_HEAD):
    wk.write(HEAD_ROW, i, t, F["head"])
wk.set_row(HEAD_ROW, 30)
for i, q in enumerate(cat_rows):
    r = FIRST + i
    c, k, a = q["c"], q["k"], q["a"]
    wk.write(r, 0, c["ticker"], F["bold"])
    wk.write(r, 1, c["name"], F["text"])
    for j, key in ((2, "date"), (3, "windowEnd")):
        d = as_date(k.get(key))
        if d:
            wk.write_datetime(r, j, d, F["date"])
    wk.write(r, 4, k.get("dateLabel", ""), F["text"])
    wk.write(r, 5, k.get("event", ""), F["text"])
    wk.write(r, 6, f"{a['drug']}: {a['indication']}" if a else "Company-level", F["text"])
    wk.write(r, 7, k.get("type", ""), F["text"])
    wk.write(r, 8, k.get("importance", ""), F["text"])
    if isinstance(k.get("posPct"), (int, float)):
        wk.write_number(r, 9, k["posPct"] / 100.0, F["pct"])
    wk.write(r, 10, k.get("certainty", ""), F["text"])
    wk.write(r, 11, k.get("winLooksLike", ""), F["text"])
    url = str(k.get("sourceUrl") or "")
    if url.startswith("http") and len(url) < 2000:
        wk.write_url(r, 12, url, F["link"], string="source")
    wk.write(r, 13, q["lst"], F["text"])
for a_, b_, w in [(0, 0, 8), (1, 1, 26), (2, 3, 14), (4, 4, 30), (5, 5, 70), (6, 6, 40), (7, 7, 20), (8, 10, 12), (11, 11, 70), (12, 13, 9)]:
    wk.set_column(a_, b_, w)
wk.freeze_panes(FIRST, 3)
wk.autofilter(HEAD_ROW, 0, K_LAST, len(K_HEAD) - 1)

# ---------------------------------------------------------------- Sources
wsr = wb.add_worksheet("Sources")
wsr.write(0, 0, "Company-level sources", F["title"])
wsr.write(1, 0, "Main filings, releases and presentations behind each company record. Drug-level and catalyst-level sources are on the company pages in the app.", F["sub"])
for i, t in enumerate(["Ticker", "Company", "Source", "Date", "Link"]):
    wsr.write(HEAD_ROW, i, t, F["head"])
for i, q in enumerate(src_rows):
    r = FIRST + i
    wsr.write(r, 0, q["c"]["ticker"], F["bold"])
    wsr.write(r, 1, q["c"]["name"], F["text"])
    wsr.write(r, 2, q["s"].get("name", ""), F["text"])
    wsr.write(r, 3, q["s"].get("date", ""), F["text"])
    url = str(q["s"].get("url") or "")
    if url.startswith("http") and len(url) < 2000:
        wsr.write_url(r, 4, url, F["link"], string=url[:120])
for a_, b_, w in [(0, 0, 8), (1, 1, 28), (2, 2, 70), (3, 3, 12), (4, 4, 90)]:
    wsr.set_column(a_, b_, w)
wsr.freeze_panes(FIRST, 2)

# ---------------------------------------------------------------- Notes
wn = wb.add_worksheet("Notes")
wn.set_column(0, 0, 28)
wn.set_column(1, 1, 130)
notes = [
    ("Value screen", "Rows marked Value screen in the List column are companies researched for the tracker's value screen: 20 companies that three independent reviewers picked from the 40 cheapest-looking names of a first pass over about 260 US-listed biotechs, researched from primary sources with a second check. They have no catalyst rank. The tracker's Value screen tab gives the reason each is priced where it is."),
    ("What this is", f"The {sum(1 for c in companies if c.get('rank'))} biotech companies researched for the catalyst tracker, ranked by the significance of their catalysts over the 18 months to {meta.get('windowEnd', '')}. Any company marked Bench is researched to the same depth but not published in the app."),
    ("Dates", f"Research as of {AS_OF}. Share prices are the {PRICE_DATE} close from Yahoo Finance. Share counts, cash and debt come from each company's latest 10-Q or later prospectus (see Sources)."),
    ("Colour code", "Blue text = an input you can change. Black = a formula on the same sheet. Green = a formula that reads another sheet. Each formula is saved with its computed value."),
    ("Units", "USD millions unless the header says otherwise. Share counts in millions. Probabilities and margins are stored as fractions and shown as percentages."),
    ("Ranking", "About 75 candidates from eight research sweeps were ranked independently by three reviewers (risk-adjusted upside, catalyst quality and timing, and a skeptic). Rank is their combined vote. Bench companies have no rank."),
    ("How a drug is valued", "Sales ramp along an S-curve from launch to peak sales, hold to loss of exclusivity, then erode by modality. Profit = sales x the company's margin (ramping over the first three launch years), taxed at 21% and discounted at mid-year. The Pipeline sheet carries the result as 'PV of profit per $1 of peak sales' so that rNPV = P(FDA approval) x (peak sales x PV factor + milestones) - development risk weight x remaining development cost."),
    ("Discount rates", "9% for profitable commercial companies, 10.5% for commercial-stage companies not yet profitable, 12% for clinical-stage companies. The PV factors on the Pipeline sheet were computed at these rates; to test another rate use the app, where the full model reruns."),
    ("Company value", "Equity value = pipeline rNPV + cash and investments - debt + other disclosed assets. rNPV per share divides by diluted shares. The model usually lands below the share price: it gives no credit for tax shields from past losses, early research and platform value, or a takeover premium."),
    ("Probabilities", "P(next catalyst) is the chance the next readout or FDA decision is positive. P(FDA approval) is the cumulative chance of approval in that indication. Both start from industry base rates by phase and therapeutic area (BIO, Informa and QLS, 2011-2020) and move on the drug's own evidence. They are research judgments."),
    ("Fact-checking", "Most company records were re-checked against primary sources by a second analyst working independently. The Companies sheet says which; the rest are single-pass research."),
    ("Limits", "Peak sales and probabilities carry most of the uncertainty. Catalyst dates follow company guidance and move often. This is research for discussion, not investment advice."),
    ("Refreshing", "Regenerate this file from the tracker folder: node scripts/build-data.mjs --export /tmp/biotech-export.json, then python3 scripts/export_excel.py /tmp/biotech-export.json exports/biotech-catalyst-tracker.xlsx"),
]
wn.write(0, 0, "Notes and method", F["title"])
for i, (k, v) in enumerate(notes):
    wn.write(2 + i, 0, k, F["bold"])
    wn.write(2 + i, 1, v, F["wrap"])

wb.close()
print(f"Wrote {out_path}: {len(companies)} companies, {len(pipe_rows)} drug programs, {len(cat_rows)} catalysts, {len(src_rows)} sources")
