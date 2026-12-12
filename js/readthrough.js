/* Directed research leads. Match a specific patient setting before comparing
 * targets. Match strength never supplies a probability or changes a valuation. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ReadThrough = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The first common setting supplies the comparison. In particular, separate
  // acute from preventive use, and keep biomarker-defined tumors distinct.
  const settings = [
    [/intermediate.risk.*(?:non.muscle.invasive bladder|nmibc)/, 'intermediate-risk bladder cancer', 'Distinguish prevention of recurrence after resection from chemoablation of recurrent low-grade tumors. The endpoints differ.'],
    [/^first.line metastatic non.small cell lung cancer/, 'first-line metastatic non-small cell lung cancer', 'Match squamous histology and drug combinations. Progression-free survival alone cannot establish an overall survival advantage.'],
    [/\bachondroplasia\b/, 'achondroplasia', 'Check age, growth plates and follow-up before comparing annual growth rates.'],
    [/\bschizophrenia\b/, 'schizophrenia', 'Check acute and maintenance settings separately, including treatment discontinuation.'],
    [/lupus nephritis/, 'lupus nephritis', 'Compare renal response criteria, kidney function at entry and duration of follow-up.'],
    [/\b(?:systemic lupus|sle|lupus)\b/, 'lupus', 'Renal and nonrenal populations can differ. A systemic response need not imply a kidney benefit.'],
    [/myositis|inflammatory myopath/, 'inflammatory myopathies', 'Compare the myositis subtypes separately, including muscle function and follow-up.'],
    [/systemic sclerosis|scleroderma/, 'systemic sclerosis', 'Skin and lung outcomes may differ. Check whether interstitial lung disease was required.'],
    [/generali[sz]ed myasthenia gravis|\bgmg\b/, 'generalized myasthenia gravis', 'Compare antibody status, prior treatment and the timing of daily activity assessments.'],
    [/hereditary angioedema|\bhae\b/, 'hereditary angioedema', 'Compare baseline attack rates and follow-up within the same treatment setting.', /prophyla|prevent/, /acute|on.demand/],
    [/focal.onset seizures|focal epilepsy/, 'focal seizures', 'Compare background therapy, seizure frequency and observation periods.'],
    [/dravet syndrome/, 'Dravet syndrome', 'Compare ages and genetic eligibility. Exclude results pooled across syndromes.'],
    [/rett syndrome/, 'Rett syndrome', 'Check age, functional status, follow-up and how improvement was measured.'],
    [/pkp2/, 'PKP2 cardiomyopathy', 'Check cardiac function at entry, arrhythmia burden and follow-up.'],
    [/hunter syndrome|\bmps ii\b/, 'Hunter syndrome', 'Compare age, neurological involvement and whether functional outcomes support biomarker changes.'],
    [/huntington.s disease/, 'Huntington’s disease', 'Compare disease stage, control group and duration of functional follow-up.'],
    [/friedreich.{0,2} ataxia/, 'Friedreich ataxia', 'Cardiac and neurological outcomes can diverge. Check the primary endpoint.'],
    [/duchenne muscular dystrophy/, 'Duchenne muscular dystrophy', 'Match eligible mutations, age and walking ability before comparing results.'],
    [/sickle cell disease/, 'sickle cell disease', 'Compare baseline severity, eligibility and sustained freedom from crises.'],
    [/severe hypertriglycerid/, 'severe hypertriglyceridemia', 'Distinguish changes in triglycerides from evidence on pancreatitis events.'],
    [/alpha.1 antitrypsin deficiency|\baatd\b/, 'alpha-1 antitrypsin deficiency', 'Distinguish correction from suppression of the protein and separate lung from liver outcomes.'],
    [/transthyretin|\battr/, 'transthyretin amyloidosis', 'Distinguish protein stabilization from lowering. Check organ involvement and functional endpoints.', /cardiomyopathy/, /polyneuropathy/],
    [/\bobesity\b/, 'obesity', 'Compare route, trial duration, attrition, lean mass and tolerability at similar follow-up.'],
    [/\bmash\b|steatohepatitis/, 'MASH', 'Check fibrosis stage and whether the result measures histology or clinical events.'],
    [/wet amd|\(wet\) age.related|neovascular age.related/, 'wet AMD', 'Compare vision, durability, rescue treatment and previous anti-VEGF use.'],
    [/geographic atrophy/, 'geographic atrophy', 'Compare lesion location, rate of progression and effects on vision.'],
    [/thyroid eye disease/, 'thyroid eye disease', 'Separate active and chronic disease and check duration of response.'],
    [/relapsing (?:forms of )?multiple sclerosis/, 'relapsing multiple sclerosis', 'Check prior treatment, disability progression and follow-up.'],
    [/immune thrombocytopenia/, 'immune thrombocytopenia', 'Compare prior treatments and the duration of platelet responses.'],
    [/iga nephropathy/, 'IgA nephropathy', 'Look for sustained renal benefit alongside any change in proteinuria.'],
    [/ulcerative colitis/, 'ulcerative colitis', 'Compare prior biologic use and separate induction from maintenance results.'],
    [/hidradenitis suppurativa/, 'hidradenitis suppurativa', 'Check severity, response thresholds, placebo response and follow-up.'],
    [/atopic dermatitis/, 'atopic dermatitis', 'Match disease severity, prior treatment and the clinical response threshold.'],
    [/plaque psoriasis/, 'plaque psoriasis', 'Compare skin clearance thresholds and durability.'],
    [/platinum.resistant ovarian/, 'platinum-resistant ovarian cancer', 'Compare biomarker thresholds, prior lines and duration of response.'],
    [/metastatic castration.resistant prostate|^mcrpc\b/, 'metastatic castration-resistant prostate cancer', 'Check target expression, previous taxane exposure and whether endpoints measure survival.'],
    [/\bnpm1/, 'NPM1-mutated leukemia', 'Check the specific mutation, treatment line and combination partners.', /newly diagnosed/, /relaps|refractory/],
    [/exon 20 insertions?/, 'EGFR exon 20 insertion lung cancer', 'Check treatment line and whether the study tested monotherapy or a combination.'],
    [/g12d.*(?:nsclc|non.small cell lung)/, 'G12D lung cancer', 'Compare previous treatment and concurrent therapies.'],
    [/g12d.*pancreatic/, 'G12D pancreatic cancer', 'Compare previous treatment and concurrent therapies.'],
    [/g12d.*colorectal/, 'G12D colorectal cancer', 'Compare previous treatment and concurrent therapies.'],
    [/(?:previously treated|extensive.stage) small.cell lung cancer/, 'small cell lung cancer', 'Separate previously treated patients from first-line combinations.'],
    [/neuroendocrine carcinoma/, 'neuroendocrine carcinoma', 'Match the primary tumor site and exclude small cell lung cancer from extrapulmonary comparisons.'],
    [/first.line.*head and neck squamous/, 'first-line head and neck cancer', 'Compare HPV status, PD-L1 eligibility and combination partners.'],
    [/first.line metastatic pancreatic/, 'first-line pancreatic cancer', 'Check genomic selection and separate combination effects from individual drug effects.'],
    [/(?:her2.negative|her2-).*breast cancer/, 'HER2-negative breast cancer', 'Check endocrine resistance, prior CDK4/6 therapy and genomic subgroups.'],
    [/(?:previously treated|advanced|recurrent).*endometrial cancer/, 'advanced endometrial cancer', 'Check prior chemotherapy, immunotherapy and biomarker selection.'],
    [/large b.cell lymphoma/, 'large B-cell lymphoma', 'Check treatment line and disease status. Consolidation and relapsed disease have different goals.'],
    [/pulmonary arterial hypertension/, 'pulmonary arterial hypertension', 'Compare route, background treatment and follow-up. Check the exact product rights.'],
    [/^idiopathic pulmonary fibrosis/, 'idiopathic pulmonary fibrosis', 'Check baseline lung function, trial duration and background therapy.']
  ];

  // Related phrases from target fields. These are common biological features,
  // not a claim that every drug in a group has the same mechanism.
  const features = [
    [/m1 and m4/, 'M1 and M4 receptors'],
    [/psma.*cd3/, 'PSMA × CD3'], [/\bcd19\b/, 'CD19'], [/\bcd20\b/, 'CD20'],
    [/fcRn|neonatal fc receptor/i, 'FcRn'], [/baff.*april/, 'BAFF and APRIL'],
    [/klkb1|prekallikrein/, 'prekallikrein'], [/mecp2/, 'MECP2'], [/pkp2/, 'PKP2'],
    [/iduronate.2.sulfatase/, 'iduronate-2-sulfatase'], [/\bhtt\b|huntingtin/, 'huntingtin'],
    [/frataxin/, 'frataxin'], [/apoc3/, 'APOC3'], [/serpina1/, 'SERPINA1'],
    [/transthyretin|\bttr\b/, 'transthyretin'], [/inhbe/, 'INHBE'],
    [/glp.1.*gip/, 'GLP-1 and GIP receptors'], [/amylin.*calcitonin/, 'amylin and calcitonin receptors'],
    [/thyroid hormone receptor beta/, 'THR-beta'], [/vegf/, 'VEGF signaling'],
    [/igf.1r/, 'IGF-1R'], [/spleen tyrosine kinase/, 'SYK'], [/il.17a.*il.17f/, 'IL-17A and IL-17F'],
    [/folate receptor alpha/, 'folate receptor alpha'], [/menin.kmt2a/, 'menin–KMT2A'],
    [/egfr.*exon 20/, 'EGFR exon 20'], [/ras.*g12d/, 'RAS G12D'], [/\bdll3\b/, 'DLL3'],
    [/kat6a/, 'KAT6A'], [/prostacyclin \(ip\) receptor/, 'prostacyclin receptor']
  ];
  const clean = text => (text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const specific = text => text.length > 2 && !/^(?:unknown|n\/a|none|not |multiple|undisclosed|various|other|unspecified|unclear|solid tumo|cancer$|autoimmune disease$)/.test(text);
  const genericCaution = 'Check eligibility, comparator, study design and follow-up before comparing the results.';

  function describe(a, ticker) {
    const indication = clean(a.indication).split(/;|, with lupus and other|\(also tested|, separate from|, excluding| as later options/)[0];
    const target = clean(a.target);
    const modality = clean(a.modality);
    const name = clean(a.drug).split(/ \(| \[/)[0];
    const brand = clean(a.brand).split(/ \(|, | \/ /)[0];
    const tags = settings.filter(([re]) => re.test(indication));
    const feature = features.find(([re]) => re.test(target))?.[1];
    return {a, ticker, id:ticker + ':' + a.id, target, modality, name, brand, tags, feature, indication,
      competition:clean(a.competition), category:clean(a.categoryName),
      cell:/cell (?:or gene )?therapy|car.t|car.nk/.test(modality)};
  }

  function mentions(row, peer) {
    return [peer.name, peer.brand].some(name => name.length >= 5 && specific(name) &&
      new RegExp('(?:^|[^a-z0-9])' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
        '(?:$|[^a-z0-9])').test(row.competition));
  }

  function relationship(x, y) {
    if (x.ticker === y.ticker) return;
    const common = x.tags.find(t => y.tags.includes(t));
    const sameTarget = specific(x.target) && x.target === y.target;
    const sameDisease = specific(x.indication) && x.indication === y.indication;
    if (!common && !(sameDisease && sameTarget)) return;
    const [, disease, caution, ...subsets] = common || [null, x.a.indication, genericCaution];
    if (subsets.length && !subsets.some(re => re.test(x.indication) && re.test(y.indication))) return;
    if (disease === 'lupus' && [x,y].some(r => /extrarenal/.test(r.indication)) &&
        [x,y].some(r => /lupus nephritis/.test(r.indication))) return;
    if (disease === 'HER2-negative breast cancer') {
      const first = r => /first.line/.test(r.indication);
      if (first(x) !== first(y)) return;
      const status = r => /without a detected pik3ca/.test(r.indication) ? -1 :
        /pik3ca.mut/.test(r.indication) ? 1 : 0;
      if (status(x) * status(y) < 0) return;
    }

    // Only link commercial rights when both records actually identify the same product.
    if ([x,y].every(r => /tyvaso dpi/i.test(r.a.brand) && /royalty/i.test(r.a.rights))) {
      return {kind:'Shared product', strength:'High',
        reason:'Both records identify Tyvaso DPI. United Therapeutics sells it and MannKind shares in the economics through royalties and supply.',
        caution:'Isolate DPI sales from other Tyvaso formulations and account for royalties already sold.',
        positive:'Higher eligible DPI sales could increase both sales and royalty receipts.',
        negative:'Lower DPI demand could reduce both cash flows. Check whether the news concerns only a different formulation.'};
    }
    if (disease === 'first-line pancreatic cancer' &&
        [x,y].some(r => /mtap deletion/.test(r.indication) && /daraxonrasib/i.test(r.a.rights) && /supply agreement/i.test(r.a.rights)) &&
        [x,y].some(r => r.name === 'daraxonrasib')) {
      return {kind:'Combination partner', strength:'High',
        reason:'The first-line pancreatic combination includes Revolution’s daraxonrasib under a clinical supply agreement.',
        caution:'The combination selects for MTAP deletion. Each company retains its own commercial rights.',
        positive:'Check whether the combination gains support and whether access to supply extends to later trials.',
        negative:'Identify which component drove the setback and whether the issue affects use of the partner drug.'};
    }
    const related = x.feature && x.feature === y.feature;
    const label = related ? x.feature : sameTarget ? x.a.target : null;
    const sameType = x.modality && x.modality === y.modality;
    const sharedClass = x.category && x.category === y.category;
    const forward = mentions(x,y);
    const cited = forward || mentions(y,x);
    const cell = x.cell && y.cell;
    const immune = /^(?:lupus|inflammatory myopathies|systemic sclerosis)/.test(disease) &&
      [x,y].every(r => r.cell || /cd19.*cd3/.test(r.target));
    const named = cited ? ' The competition review for ' + (forward ? x.ticker : y.ticker) + ' names the other drug.' : '';
    if (label) {
      // Reserve High for close target and modality matches in comparable settings.
      const high = sameType && (sameTarget || /^(?:MECP2|PKP2|BAFF and APRIL|SYK|IL-17A and IL-17F)$/.test(label))
        && !/large B-cell lymphoma|pulmonary arterial|small cell lung|neuroendocrine carcinoma/.test(disease)
        && /\boral\b/i.test(x.a.drug) === /\boral\b/i.test(y.a.drug)
        && ![x,y].some(r => r.tags.length > 1);
      return {kind:sameTarget ? 'Same target' : 'Shared biology', strength:high ? 'High' : 'Medium',
        reason:'Both programs address ' + disease + ' and involve ' + label + '.' + named,
        caution,
        positive:'A clinical benefit could strengthen the evidence for ' + label + ' and increase the benefit patients expect from ' + y.ticker + '.',
        negative:'Check for a problem tied to ' + label + ' before revising assumptions for ' + y.ticker + '. A drug-specific failure could reduce competition.'};
    }
    if (cell || immune) {
      return {kind:cell ? 'Cell therapy peers' : 'Immune reset', strength:'Medium',
        reason:'Both programs address ' + disease + ' using ' + (cell ? 'cell therapies.' : 'different immune approaches.') +
          (x.target && y.target ? ' Their targets differ (' + x.a.target + ' vs. ' + y.a.target + ').' : '') + named,
        caution,
        positive:'Compare durable responses and treatment burden. A strong result could attract more patients to this approach and challenge ' + y.ticker + ' to show an advantage.',
        negative:'Check whether the setback reflects patient selection, the target or the treatment platform before applying it to ' + y.ticker + '.'};
    }
    if (!cited && !sharedClass) return;
    return {kind:'Clinical benchmark', strength:'Low',
      reason:'Both address ' + disease + '.' + (cited ? named : ' The tracker groups them in the same clinical category.'),
      caution:caution + ' This is a competitive comparison only.',
      positive:'Revisit uptake and peak sales for ' + y.ticker + ' if patients could switch to the competing drug.',
      negative:'A weaker rival may leave more market share for ' + y.ticker + '. The peer’s clinical evidence is unchanged.'};
  }

  function build(companies) {
    const records = new Map();
    for (const c of companies) {
      for (const a of c.assets || []) {
        if (!c.ticker || !a.id || !a.indication) continue;
        const row = describe(a,c.ticker);
        records.set(row.id,row);
      }
    }
    const results = [];
    for (const from of records.values()) {
      for (const to of records.values()) {
        const match = relationship(from,to);
        if (match) results.push({from:from.id, to:to.id, ...match});
      }
    }
    return results;
  }
  return {build};
});
