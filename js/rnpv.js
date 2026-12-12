/*
 * rNPV engine. One source of truth for every valuation number in the tracker.
 * Loaded by the browser app (window.RNPV) and by the Node build / validation
 * scripts (require). Pure functions, no dependencies, no I/O.
 *
 * Method, per asset (one drug in one indication):
 *   sales(year)   = peak sales x S-curve ramp from launch to peak, flat to loss of
 *                   exclusivity (LOE), then erosion by modality
 *   profit(year)  = sales x company's pre-tax margin on end-market sales
 *                   x launch-phase margin ramp x (1 - tax)
 *   PV            = sum of profit / (1 + r)^(years from valuation date), mid-year
 *   rNPV          = P(approval) x (PV of profits + PV of partner milestones)
 *                   - risk-weighted PV of remaining development cost
 * Company sum-of-parts = sum of asset rNPVs + cash - debt + other assets.
 *
 * Two harsher readings of the same sum, per company (README, "Stress test and value after costs"):
 *   after costs   = the sum less the spending the drug-by-drug model leaves out, with the shares
 *                   the company will probably have to sell (company.spending, or the figure
 *                   researched in a gap-closing case); the new shares are counted at the share
 *                   price, or at the model value per share when that is lower
 *   stress test   = odds of approval cut by a third for drugs not yet approved, the commercial
 *                   value of every drug cut by a quarter, nothing for a drug before Phase 3
 *   both together = the stress test less the same costs, and less the development the sum sets
 *                   against the drugs before Phase 3 (dropped with them, but still paid)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RNPV = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULTS = {
    valuationDate: 2026.9, // 25 Nov 2026 as a decimal year
    taxRate: 0.21,
    yearsAfterLoe: 6
  };

  var STAGES = ['Preclinical', 'Phase 1', 'Phase 2', 'Phase 3', 'Filed', 'Approved'];

  // Discount rate by company profile (percent). A company file can override it.
  var DISCOUNT_BY_PROFILE = {
    profitable_commercial: 9,
    commercial_stage: 10.5,
    clinical_stage: 12
  };

  // null, undefined and '' count as missing and take the default.
  function num(x, d) {
    if (x == null || x === '') return d === undefined ? 0 : d;
    var n = Number(x);
    return isFinite(n) ? n : (d === undefined ? 0 : d);
  }
  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function smoothstep(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }

  // Share of pre-LOE sales retained in each year after loss of exclusivity.
  // Specific classes are tested first so "small interfering RNA" or "T-cell engager"
  // do not fall into the small-molecule or cell-therapy curves.
  var EROSION = {
    advanced: [0.90, 0.80, 0.70, 0.60, 0.50, 0.40], // gene and cell therapies
    biologic: [0.80, 0.62, 0.48, 0.38, 0.30, 0.24], // antibodies, peptides, proteins, RNA medicines
    small: [0.40, 0.20, 0.10, 0.05, 0.03, 0.02]     // small molecules
  };
  function erosionClass(modality) {
    var m = String(modality || '').toLowerCase();
    if (/\b(gene therapy|gene editing|gene edit|base edit|cell therapy|car-?t|aav)\b/.test(m)) return 'advanced';
    if (/rna\b|oligonucleotide|antibody|\bmab\b|peptide|protein|enzyme|engager|conjugate|vaccine|biologic|radio/.test(m)) return 'biologic';
    if (/small[- ]molecule|\boral\b/.test(m)) return 'small';
    return 'biologic';
  }
  function erosionProfile(modality) { return EROSION[erosionClass(modality)]; }

  function loeYearOf(a) { return num(a.loeYear, num(a.launchYear) + 13); }

  // Sales multiplier for calendar year y from loss of exclusivity (1 while exclusive).
  function erosionFactor(a, y) {
    var loe = loeYearOf(a);
    var loeY = Math.floor(loe);
    if (y < loeY) return 1;
    var protectedFrac = loe - loeY; // part of year loeY still exclusive
    var er = erosionProfile(a.modality);
    var k = y - loeY;
    var before = k === 0 ? 1 : (er[k - 1] === undefined ? 0 : er[k - 1]);
    var after = er[k] === undefined ? 0 : er[k];
    return protectedFrac * before + (1 - protectedFrac) * after;
  }

  function isMarketed(a, t0) { return num(a.currentAnnualSalesUSDm) > 0 && num(a.launchYear) <= t0; }

  // End-market sales (USD millions) for calendar year y, before probability weighting.
  function salesInYear(a, y, t0) {
    var peak = num(a.peakSalesUSDm);
    var launch = num(a.launchYear);
    var ytp = Math.max(1, num(a.yearsToPeak, 6));
    var y0 = Math.floor(t0);
    var cur = num(a.currentAnnualSalesUSDm);
    var marketed = isMarketed(a, t0);
    if (marketed && loeYearOf(a) <= t0) {
      // Exclusivity has already gone: today's run-rate reflects the erosion so far,
      // so decline from it rather than applying the erosion curve a second time.
      var f0 = erosionFactor(a, y0), fy = erosionFactor(a, y);
      return f0 > 0 ? cur * fy / f0 : cur * Math.pow(0.8, y - y0);
    }
    var base;
    if (marketed) {
      // Already on the market: glide from today's run-rate to peak.
      var peakYear = Math.max(launch + ytp, y0 + 1);
      var x = (y - y0) / (peakYear - y0);
      base = peak >= cur ? cur + (peak - cur) * smoothstep(x) : cur + (peak - cur) * clamp(x, 0, 1);
    } else {
      base = peak * smoothstep((y + 0.5 - launch) / ytp);
    }
    return base * erosionFactor(a, y);
  }

  // Launch-phase margin ramp: selling costs run ahead of sales in the first years.
  // Royalty streams have no selling cost, so no ramp.
  function marginRamp(a, y) {
    var type = (a.econ && a.econ.type) || 'owned';
    if (type === 'royalty') return 1;
    var k = y - Math.floor(num(a.launchYear));
    if (k <= 0) return 0.4;
    if (k === 1) return 0.6;
    if (k === 2) return 0.8;
    return 1;
  }

  // Probability that remaining development spend is actually incurred.
  // Late-stage spend is committed; early-stage spend only happens if earlier trials work.
  function devRiskWeight(stage, loa) {
    if (stage === 'Phase 2') return 0.35 + 0.65 * Math.min(1, loa / 0.5);
    if (stage === 'Phase 1' || stage === 'Preclinical') return 0.15 + 0.85 * Math.min(1, loa / 0.4);
    return 1;
  }

  function approvalProb(a) {
    if (a.stage === 'Approved') return 1;
    return clamp(num(a.pos && a.pos.approvalPct) / 100, 0, 1);
  }

  // Stress test: the same sum of the parts on harsher inputs. Odds of approval are cut by a third for a drug not yet approved, the
  // commercial value of every drug (profits and partner milestones) by a quarter, and a drug before Phase 3 counts for nothing:
  // neither its value nor its remaining development cost. Cash, debt and other assets are left as they are.
  var STRESS = { oddsFactor: 2 / 3, valueFactor: 0.75, firstStage: 'Phase 3' };
  function stressedRNPV(stage, v, s) {
    if (STAGES.indexOf(stage) < STAGES.indexOf(s.firstStage)) return 0;
    var loa = stage === 'Approved' ? 1 : clamp(v.loa * s.oddsFactor, 0, 1);
    return loa * s.valueFactor * (v.pvCommercial + v.pvMilestones) - devRiskWeight(stage, loa) * v.pvDevCost;
  }

  function valueAsset(a, opts) {
    var o = Object.assign({}, DEFAULTS, opts || {});
    var r = num(o.discountRate, 0.12);
    var t0 = o.valuationDate;
    var y0 = Math.floor(t0);
    var loa = approvalProb(a);
    var margin = clamp(num(a.econ && a.econ.netMarginPct) / 100, 0, 1);
    var endY = Math.floor(loeYearOf(a)) + o.yearsAfterLoe;
    if (isMarketed(a, t0) && loeYearOf(a) <= t0) endY = Math.max(endY, y0 + 8); // post-exclusivity tail from today

    var schedule = [];
    var pvCommercial = 0;
    for (var y = y0; y <= endY; y++) {
      var span = y === y0 ? y0 + 1 - t0 : 1; // part of the year still ahead
      var mid = y === y0 ? (t0 + y0 + 1) / 2 : y + 0.5;
      var sales = salesInYear(a, y, t0);
      var profit = sales * margin * marginRamp(a, y) * (1 - o.taxRate) * span;
      var df = Math.pow(1 + r, -(mid - t0));
      pvCommercial += profit * df;
      schedule.push({ year: y, sales: sales, afterTaxProfit: profit, discountFactor: df });
    }

    // Partner milestones still to be earned: half by launch, half by peak year.
    var ms = num(a.milestonesUSDm);
    var pvMilestones = 0;
    if (ms > 0) {
      var tA = Math.max(t0, num(a.launchYear));
      var tB = Math.max(tA, num(a.launchYear) + num(a.yearsToPeak, 6));
      pvMilestones = (1 - o.taxRate) * 0.5 * ms * (Math.pow(1 + r, -(tA - t0)) + Math.pow(1 + r, -(tB - t0)));
    }

    // Remaining development cost, spread evenly from now to launch.
    var dev = num(a.remainingDevCostUSDm);
    var pvDevCost = 0;
    if (dev > 0) {
      var tEnd = Math.max(t0 + 0.5, num(a.launchYear));
      pvDevCost = dev * Math.pow(1 + r, -((tEnd - t0) / 2));
    }
    var w = devRiskWeight(a.stage, loa);

    var unriskedNPV = pvCommercial + pvMilestones - pvDevCost;
    var rNPV = loa * (pvCommercial + pvMilestones) - w * pvDevCost;

    // What the next catalyst is worth. A hit lifts P(approval) to P(approval | hit) and
    // re-weights the remaining development cost at that probability. A miss ends the
    // indication but still carries the development spend already committed. Built so that
    // P(hit) x value-if-hit + P(miss) x value-if-miss equals today's rNPV.
    var pNext = clamp(num(a.pos && a.pos.nextCatalystPct, 100) / 100, 0, 1);
    var loaIfHit = a.stage === 'Approved' ? 1 : (pNext > 0 ? Math.min(1, loa / pNext) : loa);
    var wHit = devRiskWeight(a.stage, loaIfHit);
    var rNPVIfHit = loaIfHit * (pvCommercial + pvMilestones) - wHit * pvDevCost;
    var wMiss = pNext < 1 ? Math.max(0, (w - pNext * wHit) / (1 - pNext)) : 0;
    var rNPVIfMiss = -wMiss * pvDevCost;

    return {
      loa: loa,
      pvCommercial: pvCommercial,
      pvMilestones: pvMilestones,
      pvDevCost: pvDevCost,
      devRiskWeight: w,
      unriskedNPV: unriskedNPV,
      rNPV: rNPV,
      pNext: pNext,
      rNPVIfHit: rNPVIfHit,
      rNPVIfMiss: rNPVIfMiss,
      schedule: schedule
    };
  }

  function discountRateFor(company) {
    var v = company.valuation || {};
    if (v.discountRatePct != null && isFinite(Number(v.discountRatePct))) return Number(v.discountRatePct) / 100;
    var p = DISCOUNT_BY_PROFILE[company.profile];
    return (p === undefined ? 12 : p) / 100;
  }

  // Reuse the same issuance assumptions when only a single catalyst resolves.
  function spendingForEquity(company, equity, opts) {
    var o = opts || {}, m = company.market || {};
    var r = o.discountRate != null ? o.discountRate : discountRateFor(company);
    var shares = num(m.sharesDilutedM) || num(m.sharesBasicM);
    var perShare = shares ? equity / shares : null, price = num(m.price);
    // Spending the drug-by-drug sum leaves out (README, "Pipeline promise and spending"): corporate overhead and research that belongs to
    // no modelled drug, charged at a flat yearly rate until the company funds itself, and the equity it must sell to get there. The three
    // inputs are researched per company (company.spending); null when the record has none.
    // The new shares are counted at the share price, or at the model value per share when that is lower (since 9 Dec 2026). A buyer who
    // paid more than the model value would hand the difference to today's holders, and the value after costs could then come out above
    // the value before them. With a model value of zero or less no price on the model sells the shares, so the spending comes off and
    // nothing is raised (issueBasis 'unsold').
    var sp = null, sIn = company.spending;
    if (sIn && num(sIn.annualUSDm) >= 0 && num(sIn.untilYear) > 0 && shares) {
      var tNow = o.valuationDate || DEFAULTS.valuationDate;
      var T = clamp(num(sIn.untilYear) - tNow, 0, 12);
      var pvSpend = r === 0 ? num(sIn.annualUSDm) * T :
        T > 0 ? num(sIn.annualUSDm) * (1 - Math.pow(1 + r, -T)) / Math.log(1 + r) : 0; // a level yearly flow, discounted continuously
      var raise = Math.max(0, num(sIn.raiseUSDm));
      var atPrice = price > 0 && price <= perShare;                                // the market asks no more than the model value
      var issuePrice = raise > 0 ? (atPrice ? price : Math.max(0, perShare)) : 0;  // 0: nothing to sell, or no price that sells it
      var raised = issuePrice > 0 ? raise : 0;
      var newShares = issuePrice > 0 ? raise / issuePrice : 0;
      var equityAfter = equity - pvSpend + raised;
      var perShareAfter = equityAfter / (shares + newShares);
      sp = {
        annual: num(sIn.annualUSDm), untilYear: num(sIn.untilYear), years: T, pv: pvSpend,
        raise: raise,                 // the equity the record says must be sold
        raised: raised,               // what the reading counts: the same, or nothing when the shares cannot be priced
        issuePrice: issuePrice, issueBasis: raise > 0 ? (atPrice ? 'price' : issuePrice > 0 ? 'model' : 'unsold') : 'none',
        newShares: newShares, dilution: newShares / shares,
        equityAfter: equityAfter, perShareAfter: perShareAfter, upsideAfter: price ? perShareAfter / price - 1 : null
      };
    }
    return sp;
  }

  // opts.discountRate (decimal) overrides the company rate.
  // opts.overrides = { [assetId]: { peakSalesUSDm, approvalPct, nextCatalystPct } }
  // opts.stress = { oddsFactor, valueFactor, firstStage } replaces any of the stress-test settings.
  function valueCompany(company, opts) {
    var o = opts || {};
    var r = o.discountRate != null ? o.discountRate : discountRateFor(company);
    var ov = o.overrides || {};
    var m = company.market || {};
    var shares = num(m.sharesDilutedM) || num(m.sharesBasicM);
    var assets = (company.assets || []).map(function (a) {
      var x = ov[a.id];
      var eff = a;
      if (x) {
        eff = Object.assign({}, a);
        if (x.peakSalesUSDm != null) eff.peakSalesUSDm = x.peakSalesUSDm;
        if (x.approvalPct != null || x.nextCatalystPct != null) {
          eff.pos = Object.assign({}, a.pos || {});
          if (x.approvalPct != null) eff.pos.approvalPct = x.approvalPct;
          if (x.nextCatalystPct != null) eff.pos.nextCatalystPct = x.nextCatalystPct;
        }
      }
      var v = valueAsset(eff, { discountRate: r, valuationDate: o.valuationDate || DEFAULTS.valuationDate, taxRate: o.taxRate == null ? DEFAULTS.taxRate : o.taxRate });
      v.id = a.id;
      v.perShare = shares ? v.rNPV / shares : null;
      v.unriskedPerShare = shares ? v.unriskedNPV / shares : null;
      v.hitPerShare = shares ? (v.rNPVIfHit - v.rNPV) / shares : null;
      v.missPerShare = shares ? (v.rNPVIfMiss - v.rNPV) / shares : null;
      v.edited = !!x;
      return v;
    });
    var pipeline = assets.reduce(function (s, v) { return s + v.rNPV; }, 0);
    var unrisked = assets.reduce(function (s, v) { return s + v.unriskedNPV; }, 0);
    var cash = num(m.cashUSDm), debt = num(m.debtUSDm);
    var other = num(company.valuation && company.valuation.otherAssetsUSDm);
    var equity = pipeline + cash - debt + other;
    var perShare = shares ? equity / shares : null;
    var price = num(m.price);
    // Shares are taken over the positive-value assets so they add to 100%.
    var positive = assets.reduce(function (s, v) { return s + Math.max(0, v.rNPV); }, 0);
    assets.forEach(function (v) { v.shareOfPipeline = positive > 0 ? Math.max(0, v.rNPV) / positive : 0; });
    var sp = spendingForEquity(company, equity, o);
    // Value after costs: from the spending inputs when the record has them, so that it moves with the model; otherwise the figure a
    // gap-closing case worked out by hand (company.gapCase.valueAfterCosts, fixed at the date of the case). Null when the record has neither.
    var gc = company.gapCase, vac = gc && gc.valueAfterCosts != null && isFinite(Number(gc.valueAfterCosts)) ? Number(gc.valueAfterCosts) : null;
    var costs = null;
    if (sp) costs = { basis: 'spending', perShare: sp.perShareAfter };
    else if (vac != null && perShare != null) costs = { basis: 'gapCase', perShare: vac };
    if (costs) costs.upside = price ? costs.perShare / price - 1 : null;
    // Stress test on the same assets, and the same test with the costs charged as well: the spending inputs are applied to the stressed
    // equity; a gap-case figure is carried over as the same deduction per share; both also lose the development of the dropped drugs.
    var S = Object.assign({}, STRESS, o.stress || {});
    assets.forEach(function (v, i) { v.stressRNPV = stressedRNPV(company.assets[i].stage, v, S); });
    var sPipeline = assets.reduce(function (s, v) { return s + v.stressRNPV; }, 0);
    var sEquity = sPipeline + cash - debt + other;
    var sPerShare = shares ? sEquity / shares : null;
    // Development the sum sets against the drugs the stress test drops, at the sum's own risk weight. A cost estimate leaves modelled
    // development to the model, so once those drugs are dropped nothing charges it. The company still pays for it, so the reading with
    // costs takes it off as well. The stress test on its own is unchanged.
    var sFirst = STAGES.indexOf(S.firstStage);
    var sDropped = assets.reduce(function (s, v, i) { return s + (STAGES.indexOf(company.assets[i].stage) < sFirst ? v.devRiskWeight * v.pvDevCost : 0); }, 0);
    var sAfter = null;
    if (sPerShare != null && costs) sAfter = sp ? (sEquity - sp.pv + sp.raised - sDropped) / (shares + sp.newShares) : sPerShare - (perShare - vac) - sDropped / shares;
    var stress = {
      oddsFactor: S.oddsFactor, valueFactor: S.valueFactor, firstStage: S.firstStage,
      pipelineRNPV: sPipeline, equityValue: sEquity, perShare: sPerShare, upside: price && sPerShare != null ? sPerShare / price - 1 : null,
      droppedDevelopment: sDropped, // charged only in the reading with costs
      perShareAfterCosts: sAfter, upsideAfterCosts: price && sAfter != null ? sAfter / price - 1 : null
    };
    return {
      discountRate: r,
      assets: assets,
      byId: assets.reduce(function (acc, v) { acc[v.id] = v; return acc; }, {}),
      pipelineRNPV: pipeline,
      pipelineUnrisked: unrisked,
      netCash: cash - debt,
      otherAssets: other,
      equityValue: equity,
      perShare: perShare,
      unriskedPerShare: shares ? (unrisked + cash - debt + other) / shares : null,
      upside: price && perShare != null ? perShare / price - 1 : null,
      spending: sp, // value after the spending the model leaves out; null unless the record estimates it
      afterCosts: costs, // { basis: 'spending' | 'gapCase', perShare, upside }; null when the record has no cost estimate
      stress: stress, // the stress test, and the stress test with the costs charged (null fields when there is no cost estimate)
      impliedByMarket: num(m.marketCapUSDm) ? num(m.marketCapUSDm) - (cash - debt) - other : null // what the market pays for the pipeline
    };
  }

  return {
    DEFAULTS: DEFAULTS,
    STRESS: STRESS,
    STAGES: STAGES,
    DISCOUNT_BY_PROFILE: DISCOUNT_BY_PROFILE,
    salesInYear: salesInYear,
    erosionProfile: erosionProfile,
    erosionClass: erosionClass,
    valueAsset: valueAsset,
    valueCompany: valueCompany,
    spendingForEquity: spendingForEquity,
    discountRateFor: discountRateFor
  };
});
