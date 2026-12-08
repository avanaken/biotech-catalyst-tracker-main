/*
 * Reading rules for ClinicalTrials.gov records: which intervention is the drug under test, what the record says the
 * drug acts on, and what kind of medicine it is. Everything here is pattern matching on the registry's own text;
 * nothing is looked up elsewhere and nothing is judged.
 */

// ---------- text ----------
const GREEK = { 'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'epsilon', 'ζ': 'zeta', 'η': 'eta', 'θ': 'theta', 'κ': 'kappa', 'λ': 'lambda', 'μ': 'mu', 'σ': 'sigma', 'τ': 'tau', 'ω': 'omega' };
export const clean = (s) => String(s == null ? '' : s).normalize('NFKC').replace(/[‐-―−]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[®™©]/g, '').replace(/[。、]/g, ' ').replace(/\s+/g, ' ').trim();
export const keyOf = (s) => clean(s).replace(/[α-ω]/g, (c) => GREEK[c] || c).toLowerCase().replace(/[^a-z0-9]+/g, '');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const sentences = (s) => clean(s).split(/(?<=[.!?;])\s+(?=[A-Z0-9("\[])/).filter(Boolean);

// ---------- sponsors ----------
const CORP = new Set(('inc incorporated corp corporation co company ltd limited llc lp plc sa se ag nv bv gmbh as ab oy kk spa srl sarl pty pte holdings holding group international global worldwide usa us america americas north europe uk china japan australia canada ireland ' +
  'pharmaceuticals pharmaceutical pharma therapeutics biotherapeutics biopharmaceuticals biopharmaceutical biopharma biosciences bioscience biotechnology biotech biologics biomedical biomedicine medicines medicine medical sciences science ' +
  'labs laboratories laboratory research development oncology genetics genomics health healthcare technologies technology and the of').split(' '));
export function sponsorKey(name) {
  let s = clean(name).toLowerCase().replace(/\(.*?\)/g, ' ').replace(/,? an? [a-z0-9 .&'-]+ (company|subsidiary|affiliate)\b.*$/, ' ').replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ');
  const t = s.split(/\s+/).filter(Boolean);
  while (t.length > 1 && CORP.has(t[t.length - 1])) t.pop();
  const kept = t.filter((w, i) => i === 0 || !CORP.has(w));
  return kept.join(' ');
}

// ---------- which intervention is the drug under test ----------
const NOT_DRUG = /\b(placebo|sham|vehicle|saline|standard[- ]of[- ]care|standard (?:therapy|treatment|chemotherapy|care)|best supportive|supportive care|dummy|comparator|investigator'?s?[- ]choice|physician'?s?[- ]choice|treatment of physician|background (?:therapy|treatment)|chemotherapy|radiotherapy|radiation therapy|surgery|no treatment|observation|soc\b|bsc\b|CABG\b|coronary artery bypass|rescue medication|premedication|pre-medication|usual care|control\b|m?FOLFOX\w*|FOLFIRI\w*|FOLFIRINOX|XELOX|CAPOX|XELIRI|R-?CHOP|R-?CHP|CHOP\b|ABVD|NaCl|sodium chloride|glucose|dextrose|water for injection|diluent|excipient|local equivalent|if not available)/i;
const FORM = /\b((?:sustained|extended|immediate|modified|controlled|delayed|prolonged)[- ]release|enteric[- ]coated|tablets?|capsules?|injections?|infusions?|solutions?|suspensions?|oral|orally|intravenous(?:ly)?|subcutaneous(?:ly)?|intramuscular(?:ly)?|intravitreal|intrathecal|topical|inhal(?:ed|ation)|ophthalmic|eye drops?|cream|gel|ointment|spray|patch|powder|granules|lyophilized|sterile|prefilled|pre-filled|syringe|autoinjector|pen|vial|formulation|for injection|monotherapy|treatment|therapy|administration|administered|single|multiple|ascending|dose|doses|dosing|level|levels|cohort|cohorts|arm|part|group|low|mid|medium|high|higher|lower|fed|fasted|fasting|test|reference|iv|sc|im|po|qd|bid|tid|qw|q2w|q3w|q4w|q6w|q8w|q12w|rp2d|mtd|open[- ]label|blinded|double[- ]blind|regimen|schedule|cycle|cycles|day|days|week|weeks|weekly|daily|monthly|once|twice|every|escalation|expansion|extension|titration|taken|mouth|film|ring|implant|insert|lozenge|wafer|depot|pellet|suppository|enema|foam|lotion|nasal|vaginal|rectal|buccal|sublingual|transdermal|intranasal|intradermal|intratumou?ral|intravesical|intra-articular)\b/gi;
const DOSE = /\b\d+(?:[.,]\d+)?\s?(?:mg|µg|mcg|ug|g|ml|l|iu|u|units?|%|kg|mmol|nmol|mbq|gbq|mci|vg|gc|cells?|x)\b(?:\s?\/\s?(?:kg|m2|ml|day|dose|eye|l))?/gi;
// symbols that look like a company code but name a target, a pathogen, a regimen or a class
const NOT_CODE = /^(?:CD\d+[A-Za-z]?|IL-?\d+[A-Za-z]{0,3}\d?|HER-?\d|PD-?L?-?\d|B7-?H\d|TNF\S*|IFN\S*|TGF\S*|VEGF\S*|EGFR\S*|FGFR?\d*|FGF\d+|KRAS|NRAS|HRAS|G12[A-Z]|G13[A-Z]|BCMA|GPRC5D|CLDN\S*|TROP-?2|C-?MET|HPV-?\d*|H\dN\d|COVID-?19|SARS\S*|RSV\S*|HIV-?\d?|HBV|HCV|CMV|EBV|IGG\d|FCRN|FC|CAR-?T?\d*|CAR-?NK\d*|CAR-?M|TCR-?T|TCR|NK|AAV\S*|AD\d+|CHAD\S*|MRNA|SIRNA|DNA|RNA|GLP-?1\S*|GIP\S*|FOLFOX\S*|MFOLFOX\S*|FOLFIRI\S*|FOLFIRINOX|XELOX|CAPOX|R-?CHOP\S*|\d+-?VALENT|\d+V\S*|PCV\d+|5-?FU|5-?HT\S*|P53|TP53|BRCA\d?|CDK\d+(?:\/\d+)?|PI3K\S*|JAK\d?|TYK2|BTK|BCL-?\d|BCL-?XL|MCL-?1|STAT\d|PARP\d?|PRMT5|KAT6\S*|HIF-?\d\S*|NAV\d\S*|KV\d\S*|TRPV\d|P2X\d|C\d[A-Z]?|FXI\S*|FVIII|FIX|PCSK9|ANGPTL\d|APOC3|LP\(A\)|TL1A|OX40L?|TSLP|ST2|4-1BB|CTLA-?4|LAG-?3|TIM-?3|TIGIT|DLL3|PSMA|STEAP1|NECTIN-?4|MUC\d+|GPC3|B7H3|B7H4|CEACAM\d|ROR1|EPCAM|FAP|SSTR2|GD2|HLA-\S+|MAGE-?A\d|NY-ESO-1|KRASG12\S|Q\d+[WDM]|C\d+D\d+|[DTVNMW]\d{1,2}|ICH\S*|ECOG\S*|NCI\S*|RECIST\S*|ISO\S*|\d+LU|LU-?177|\d+AC|AC-?225|\d+PB|PB-?212|\d+I|I-?131|\d+Y|Y-?90|\d+GA|GA-?68|\d+F|F-?18|\d+ZR|ZR-?89|\d+TC\S*|TC-?99M?|\d+CU|CU-?6[47]|\d+C|C-?14|14C|\[14C\]|3H|H3|B12|D3|K2|Q10|O2|CO2|H2O2|N2O|PM2\.5)$/i;
const CODE = /(?<![A-Za-z0-9])((?:[0-9]{1,2}[A-Z]{1,4}|[A-Za-z]{1,7})[- ]?[A-Z]?[0-9]{2,9}[A-Za-z0-9]{0,4}(?:-[A-Za-z0-9]{1,6})?|[A-Z]{2,6}-[A-Z]{2,8}[0-9]{0,4})(?![A-Za-z0-9])/g;
const GENERIC_NAME = /^(?:study|investigational|experimental|test|trial|active)?\s*(?:drug|product|treatment|medication|agent|intervention|article|compound|vaccine|formulation|therapy|medicinal product)?s?$/i;
// a registered name that says only what kind of medicine is given ("CAR T-cells at 3 different", "ADC")
const KIND_ONLY = /^(?:(?:autologous|allogeneic|universal|dual|target|targeted|targeting|tandem|armou?red|multi|double|triple|next|generation|fourth|third|second|novel|new|investigational|experimental|the|an?|study|humanized|human|recombinant|monoclonal|bispecific|oncolytic|engineered|modified|cells?|T|NK|CAR|CAR-?T|CAR-?NK|TCR-?T|ADC|antibody|antibodies|antibody-drug|conjugate|vaccine|virus|therapy|product|drug|mAb|gene|stem|mesenchymal|in|vivo|invivo|at|different|of|\d+)(?:[\s\-()]+|$))+$/i;
/** Written like a gene or protein symbol: two capitals, a letter with a digit, a Greek letter, or a capital inside the word. */
const STRICT = /[A-Z]{2,}|[A-Za-z]+-?\d|\d-?[A-Za-z]|[α-ω]|[a-z][A-Z]/;

/** A token written like a company's code for a product ("TQB2223", "MBRC-201"), as against a gene or protein symbol. */
export const looksLikeCode = (token) => codesIn(token).length > 0;
export function codesIn(text) {
  const out = [];
  for (const m of clean(text).matchAll(CODE)) {
    const c = m[1].trim();
    if (NOT_CODE.test(c.replace(/\s+/g, ''))) continue;
    if (/^\d+(?:mg|ml|kg|iu|ug|mcg)$/i.test(c.replace(/[- ]/g, ''))) continue;
    if (/^(?:phase|part|cohort|arm|group|stage|day|week|month|cycle|dose|level|study|period|visit|grade|type|version|protocol|year|age|aged|approximately|about|up|to|of|in|at|for|and|or|with|than|least|over|under|total|n)[- ]?\d/i.test(c)) continue;
    out.push(c);
  }
  return out;
}

/** The registered name with dose, form and schedule words taken off. */
export function agentName(raw) {
  let s = clean(raw).replace(/^(?:drug|biological|genetic|combination product|device|other)\s*:\s*/i, '');
  s = s.replace(/^\[?(?:14C|3H|C-?14|H-?3)\]?[- ]?\s*/i, '');                                    // a radiolabel in a mass-balance study: the same drug
  s = s.replace(/^(?:phase\s*[0-9IVab]{1,3}\s*)?(?:part|cohort|arm|group|period|stage|phase)\s*[A-Za-z0-9]{1,3}\s*[:\-]\s*/i, '');
  s = s.replace(/\((?:[^()]*(?:dose|mg|cohort|part|arm|level|formulation|tablet|capsule|fed|fast|test|reference|iv|sc|phase|stage|period)[^()]*)\)/gi, ' ');
  s = s.replace(DOSE, ' ').replace(FORM, ' ').replace(/\b(?:of|for|in|at|as|a|an|the|by|via|to|on)\b(?=\s*$)/gi, ' ').replace(/^\s*(?:of|for|a|an|the)\b/i, ' ');
  s = s.replace(/[\s,;:\-–\/+]+$/g, '').replace(/^[\s,;:\-–\/+]+/g, '').replace(/\s+/g, ' ').replace(/\(\s*\)/g, '').trim();
  s = s.replace(/^(?:(?:with|using|plus|and|novel|new|investigational|experimental)\s+)+/i, '');
  // "CNA3103: 5 x 10^7", "GR1603 in phase Ib", "INBRX-106 - hexavalent ...": the code is the name, the rest is commentary
  const head = s.match(/^(.+?)\s*(?::|\s+[-–]\s*(?=[A-Za-z0-9])|\s+(?:in|at|on|as|from|by|will|taken|given|administered)\b)/i);
  if (head && codesIn(head[1]).length && head[1].split(/\s+/).length <= 3) s = head[1];
  else if (codesIn(s).length && s.split(/\s+/).length > 3) s = codesIn(s)[0];
  if (codesIn(s).length) { const cut = s.replace(/\s+\d{1,3}$/, ''); if (cut !== s && codesIn(cut).length) s = cut; }
  return s.replace(/[\s,;:\-–\/+(]+$/g, '').trim();
}

/** A name that could be many medicines ("Antibody", "Combination Product", "Injection"): no use for looking one drug up. */
export const isGenericName = (x) => { const t = clean(x); return KIND_ONLY.test(t) || GENERIC_NAME.test(t) || NOT_DRUG.test(t) || !agentName(t) || /^(?:combination product|peptide|protein|inhibitor|agonist|antagonist|biological|genetic|radiation|immunotherapy|monoclonal antibody|antibody|active|other|unknown|various|multiple)s?$/i.test(t); };

/** Split "A + B", "A plus B", "A in combination with B" into the separate things named. */
function splitCombo(name) {
  const raw = clean(name).split(/(\s+(?:\+|plus|and|in combination with|combined with|followed by|or|versus|vs\.?)\s+|\s*\+\s*|\s*;\s*|\s*,\s+(?=[A-Z])|\s+with\s+)/i);
  const parts = [];
  let cur = '';
  for (let i = 0; i < raw.length; i++) {
    const piece = raw[i];
    if (i % 2 === 1) {                                         // a separator
      const open = (cur.match(/[(\[]/g) || []).length - (cur.match(/[)\]]/g) || []).length;
      const isWith = /^\s+with\s+$/i.test(piece);
      if (open > 0 || (isWith && !codesIn(cur).length)) { cur += piece; continue; }
      parts.push(cur); cur = '';
    } else cur += piece;
  }
  parts.push(cur);
  return parts.map((x) => x.trim()).filter(Boolean);
}

/**
 * Every drug-like thing one study gives: its cleaned name, other names, any company codes, whether it is given in an
 * experimental arm and whether the registry has indexed it. The caller decides which of these is a background drug.
 */
export function agentsOf(study) {
  const p = study.protocolSection || {};
  const ai = p.armsInterventionsModule || {};
  const arms = ai.armGroups || [];
  const expNames = new Set();
  for (const a of arms) if (a.type === 'EXPERIMENTAL' || !a.type || a.type === 'OTHER') for (const n of a.interventionNames || []) expNames.add(keyOf(n.replace(/^[^:]+:\s*/, '')));
  const title = clean((p.identificationModule || {}).briefTitle);
  const mesh = ((study.derivedSection || {}).interventionBrowseModule || {}).meshes || [];
  const meshKeys = new Set(mesh.map((m) => keyOf(m.term)).filter((k) => k.length >= 5));
  const out = [];
  for (const iv of ai.interventions || []) {
    if (!['DRUG', 'BIOLOGICAL', 'GENETIC', 'COMBINATION_PRODUCT'].includes(iv.type)) continue;
    const experimental = !arms.length || !expNames.size || expNames.has(keyOf(iv.name));
    const parts = splitCombo(iv.name);
    for (const part of parts) {
      if (NOT_DRUG.test(part)) continue;
      let name = agentName(part);
      if (name && KIND_ONLY.test(name)) {
        const inText = [...new Set(codesIn(iv.description || '').map((c) => c.toUpperCase()))], inTitle = [...new Set(codesIn(title).map((c) => c.toUpperCase()))];
        name = inText.length === 1 ? codesIn(iv.description)[0] : (!inText.length && inTitle.length === 1 ? codesIn(title)[0] : '');
      }
      if (!name || name.length < 2 || GENERIC_NAME.test(name)) continue;
      const k = keyOf(name);
      if (k.length < 3 || /^\d+$/.test(k)) continue;
      const others = parts.length === 1 ? (iv.otherNames || []).map(agentName).filter((x) => x && x.length >= 3 && x.length <= 60 && !GENERIC_NAME.test(x) && !NOT_DRUG.test(x)) : [];
      const codes = [...new Set([...codesIn(name), ...others.flatMap(codesIn)])];
      const keys = [...new Set([k, ...others.map(keyOf), ...codes.map(keyOf)])].filter((x) => x.length >= 3);
      out.push({ name, key: k, keys, type: iv.type, description: parts.length === 1 ? clean(iv.description) : '', others, codes, experimental, indexed: keys.some((x) => meshKeys.has(x)) });
    }
  }
  return out;
}

// ---------- what kind of medicine ----------
// [key, label, pattern on the text about the drug, phrases to count in the registry]. First match wins, so the narrower kinds come first.
export const KINDS = [
  ['base-edit', 'Base editing', /\bbase[- ]edit(?:or|ors|ing|ed)\b/i, ['base editing', 'base editor', 'base-edited']],
  ['prime-edit', 'Prime editing', /\bprime[- ]edit(?:or|ors|ing|ed)\b/i, ['prime editing', 'prime editor']],
  ['epi-edit', 'Epigenetic editing', /\bepigen(?:etic|omic|ome)[- ]edit(?:or|ors|ing)\b/i, ['epigenetic editing', 'epigenetic editor', 'epigenome editing']],
  ['invivo-car', 'CAR cells made inside the body', /\bin[- ]vivo(?:[- ]generated)? CAR\b|\bin[- ]vivo chimeric antigen receptor\b/i, ['in vivo CAR', 'in vivo CAR-T', 'in vivo chimeric antigen receptor']],
  ['gene-edit', 'Gene editing', /\bCRISPR\b|\bCas(?:9|12[a-z]?|13)\b|\bgen(?:e|ome)[- ]edit(?:ed|ing|or)\b|\bzinc[- ]finger nuclease\b|\bTALEN\b|\bmeganuclease\b/i, ['CRISPR', 'gene editing', 'genome editing', 'gene-edited']],
  ['car-nk', 'CAR-NK cell therapy', /\bCAR[- ]?NK\b|\bCAR[- ]engineered NK\b/i, ['CAR-NK', 'CAR NK']],
  ['tcr-t', 'TCR-T cell therapy', /\bTCR[- ]?T\b|\bT[- ]cell receptor[- ](?:engineered|transduced|modified)\b|\bTCR[- ]engineered\b/i, ['TCR-T', 'TCR-engineered T cells', 'T cell receptor engineered']],
  ['til', 'Tumor-infiltrating lymphocytes', /\btumou?r[- ]infiltrating lymphocytes?\b|\bTILs?\b/, ['tumor infiltrating lymphocytes', 'TIL therapy']],
  ['treg', 'Regulatory T-cell therapy', /\bCAR[- ]?Tregs?\b|\bregulatory T[- ]cells? (?:therapy|product)\b|\bTreg (?:cell )?therapy\b/i, ['CAR-Treg', 'regulatory T cell therapy', 'Treg therapy']],
  ['ipsc', 'Cells made from stem-cell lines', /\biPSC\b|\binduced pluripotent\b|\bpluripotent stem cell[- ]derived\b|\bhESC[- ]derived\b/i, ['iPSC-derived', 'induced pluripotent stem cell-derived', 'pluripotent stem cell-derived']],
  ['car-t', 'CAR-T cell therapy', /\bCAR[- ]?T\b|\bchimeric antigen receptor\b/i, ['CAR-T', 'chimeric antigen receptor']],
  ['cell', 'Cell therapy', /\b(?:CAR|TCR|NK|T|stem|stromal|mesenchymal|dendritic|islet|progenitor)[- ]cell (?:therapy|product|infusion|immunotherapy)\b|\bcell therapy\b|\b(?:allogeneic|autologous) [\w -]{0,30}cells\b|\bmesenchymal (?:stem|stromal) cells\b/i, ['cell therapy']],
  ['sirna', 'siRNA', /\bsiRNA\b|\bsmall[- ]interfering (?:RNA|ribonucleic)\b|\bRNAi\b|\bRNA interference\b/i, ['siRNA', 'small interfering RNA', 'RNAi']],
  ['aso', 'Antisense', /\bantisense\b|\bASOs?\b/, ['antisense oligonucleotide', 'antisense']],
  ['circ-rna', 'Circular RNA', /\bcircular RNA\b|\bcircRNA\b/i, ['circular RNA', 'circRNA']],
  ['sa-rna', 'Self-amplifying RNA', /\bself[- ]amplifying\b|\bsaRNA\b|\bsamRNA\b|\breplicon RNA\b/i, ['self-amplifying RNA', 'self-amplifying mRNA', 'saRNA']],
  ['trna', 'tRNA medicine', /\btRNA\b|\btransfer RNA\b/i, ['tRNA', 'transfer RNA']],
  ['rna-edit', 'RNA editing', /\bRNA[- ]edit(?:ing|or)\b|\bADAR\b/i, ['RNA editing', 'ADAR']],
  ['mrna', 'mRNA medicine', /\bmRNA\b|\bmessenger RNA\b|\bmodRNA\b/i, ['mRNA', 'messenger RNA']],
  ['oncolytic', 'Oncolytic virus', /\boncolytic\b/i, ['oncolytic virus', 'oncolytic']],
  ['gene-therapy', 'Gene therapy', /\bgene (?:therapy|transfer|replacement)\b|\bAAV\w*\b|\badeno[- ]associated\b|\blentivir\w+\b|\btransgene\b/i, ['gene therapy', 'adeno-associated virus', 'AAV']],
  ['phage', 'Phage therapy', /\bbacteriophages?\b|\bphage (?:therapy|cocktail)\b/i, ['bacteriophage', 'phage therapy']],
  ['microbiome', 'Live bacteria as medicine', /\blive biotherapeutic\b|\bmicrobiome\b|\bmicrobiota\b|\bbacterial consortium\b|\bengineered bacteri/i, ['live biotherapeutic', 'microbiome therapeutic', 'bacterial consortium']],
  ['alpha-rlt', 'Alpha-emitter radioligand', /\b(?:225\s?-?Ac|Ac-?225|\[225Ac\]|actinium|212\s?-?Pb|Pb-?212|\[212Pb\]|211\s?-?At|At-?211|astatine|227\s?-?Th|thorium-227|radium-223|alpha[- ](?:emitter|emitting|particle|radioligand|therapy))\b/i, ['actinium-225', '225Ac', 'Ac-225', '212Pb', 'Pb-212', 'astatine-211', '211At', 'alpha emitter']],
  ['rlt', 'Radioligand', /\bradioligand\b|\bradiopharmaceutical\b|\bradioconjugate\b|\bradio[- ]?immunotherapy\b|\bradionuclide\b|\b(?:177\s?-?Lu|Lu-?177|\[177Lu\]|lutetium|161\s?-?Tb|Tb-?161|terbium|67\s?-?Cu|Cu-?67|131\s?-?I\b|I-?131)\b/i, ['radioligand', 'radiopharmaceutical therapy', '177Lu', 'Lu-177', 'lutetium']],
  ['glue', 'Molecular glue', /\bmolecular glue\b/i, ['molecular glue']],
  ['dac', 'Degrader-antibody conjugate', /\bdegrader[- ]antibody conjugate\b|\bantibody[- ]degrader conjugate\b|\bDAC\b(?=.{0,40}degrad)/i, ['degrader-antibody conjugate', 'antibody-degrader conjugate']],
  ['degrader', 'Protein degrader', /\bdegraders?\b|\bPROTACs?\b|\bproteolysis[- ]targeting\b|\bBiDAC\b|\bLYTAC\b|\btargeted protein degradation\b/i, ['protein degrader', 'PROTAC', 'degrader']],
  ['aoc', 'Antibody-oligonucleotide conjugate', /\bantibody[- ]oligonucleotide conjugate\b|\bAOC\b|\bantibody[- ]siRNA conjugate\b/, ['antibody-oligonucleotide conjugate', 'antibody oligonucleotide conjugate', 'AOC']],
  ['isac', 'Immune-stimulating antibody conjugate', /\bimmun(?:e|o)[- ]?stimulat(?:ing|ory) antibody conjugate\b|\bISAC\b/, ['immune-stimulating antibody conjugate', 'immunostimulatory antibody conjugate', 'ISAC']],
  ['bs-adc', 'Two-target antibody-drug conjugate', /\b(?:bispecific|bi-specific|biparatopic|dual[- ]target(?:ing|ed)?)\b.{0,30}\b(?:antibody[- ]drug conjugate|ADC)\b|\b(?:bsADC|BsADC)\b/, ['bispecific antibody-drug conjugate', 'bispecific ADC', 'biparatopic antibody-drug conjugate']],
  ['dual-adc', 'Two-payload antibody-drug conjugate', /\bdual[- ]payload\b/i, ['dual-payload', 'dual payload']],
  ['pdc', 'Peptide-drug conjugate', /\bpeptide[- ]drug conjugate\b|\bPDC\b(?=.{0,30}conjugate)/i, ['peptide-drug conjugate', 'peptide drug conjugate']],
  ['adc', 'Antibody-drug conjugate', /\bantibody[- ]drug[- ]conjugates?\b|\bADCs?\b|\bimmunoconjugate\b/, ['antibody-drug conjugate', 'antibody drug conjugate']],
  ['masked', 'Masked antibody, switched on in the tumor', /\b(?:masked|conditionally[- ]activ(?:e|ated)|protease[- ]activated|probody|pro-?drug antibody)\b.{0,40}\b(?:antibody|engager|cytokine|bispecific)\b|\bprobody\b/i, ['probody', 'masked antibody', 'conditionally active', 'conditionally activated']],
  ['tce-tri', 'Three-target antibody', /\btri[- ]?specific\b|\btetra[- ]?specific\b|\bmulti[- ]?specific\b/i, ['trispecific', 'tetraspecific', 'multispecific antibody']],
  ['tce', 'T-cell engager', /\bT[- ]cell[- ]engag(?:er|ers|ing)\b|\bbispecific T[- ]cell\b|\bBiTE\b|\bCD3[- ](?:bispecific|engager)\b|\b[A-Za-z0-9-]+\s?[x×]\s?CD3\b|\bCD3\s?[x×]\s?[A-Za-z0-9-]+\b/, ['T-cell engager', 'T cell engager', 'bispecific T-cell']],
  ['bispecific', 'Two-target antibody', /\bbi[- ]?specific\b|\bbiparatopic\b|\bbsAb\b|\bdual[- ]targeting antibody\b/i, ['bispecific antibody', 'bispecific']],
  ['neo-vaccine', 'Personalized cancer vaccine', /\bneo[- ]?antigen\b|\b(?:personali[sz]ed|individuali[sz]ed) (?:cancer )?(?:vaccine|neoantigen|therapy)\b/i, ['neoantigen vaccine', 'personalized cancer vaccine', 'individualized neoantigen therapy']],
  ['vaccine', 'Vaccine', /\bvaccin(?:e|es|ation)\b|\bimmuni[sz]ation\b/i, ['vaccine']],
  ['fusion', 'Fusion protein', /\bfusion protein\b|\bFc[- ]fusion\b/i, ['fusion protein']],
  ['antibody', 'Antibody', /\bantibod(?:y|ies)\b|\bmAbs?\b|\bnanobody\b/i, ['monoclonal antibody']],
  ['enzyme', 'Enzyme or protein replacement', /\benzyme replacement\b|\brecombinant (?:human )?(?:enzyme|protein|factor)\b/i, ['enzyme replacement therapy']],
  ['cyclic', 'Macrocyclic peptide', /\bmacrocycl(?:e|ic)\b|\bbicyclic peptide\b|\bcyclic peptide\b/i, ['macrocyclic peptide', 'bicyclic peptide', 'macrocycle']],
  ['peptide', 'Peptide', /\bpeptide\b/i, ['peptide']],
  ['small', 'Small molecule', /\bsmall[- ]molecule\b|\b(?:tablets?|capsules?)\b|\boral(?:ly)?\b/i, []],
];

// what the ending of a drug's own name says about its kind
const NAME_KIND = [
  ['adc', /(?:mab|tug|bart|mig) [a-z]*(?:tecan|dotin|tansine|micin|tesirine|xetan)\b/i], ['bispecific', /[a-z]{4,}mig\b/i], ['antibody', /[a-z]{4,}(?:mab|tug|bart)\b/i], ['sirna', /[a-z]{3,}siran\b/i], ['aso', /[a-z]{3,}rsen\b/i],
  ['car-t', /[a-z]{3,}(?:cabtagene|leucel)\b/i], ['oncolytic', /[a-z]{3,}repvec\b/i], ['gene-therapy', /[a-z]{3,}gene [a-z]{3,}vec\b/i], ['cell', /[a-z]{4,}cel\b/i],
  ['fusion', /[a-z]{3,}(?:bercept|tercept|nercept|nacept|facept|tacept|cicept)\b/i], ['enzyme', /[a-z]{4,}ase (?:alfa|beta|pegol)\b/i], ['peptide', /(?<!nucleo)(?<!pep)[a-z]{3,}tide\b/i],
  ['small', /[a-z]{4,}(?:nib|ciclib|rasib|lisib|sertib|parib|stat|gliptin|gliflozin|vir|azole|sartan|dipine|setron|grel|xaban|gatran|lukast|triptan|gepant|pitant|caftor|degib|denib|zomib|glipron|platin|taxel|rubicin|mycin|cillin|floxacin|lutamide|estrant)\b/i],
];
export function kindsOfName(names) { const t = names.join(' ; '); return NAME_KIND.filter((k) => k[1].test(t)).map((k) => k[0]); }
export function kindsInText(text) { return KINDS.filter((k) => k[2].test(text)).map((k) => k[0]); }

// ---------- what the record says the drug acts on ----------
const ROLE = 'inhibitors?|antagonists?|agonists?|activators?|modulators?|degraders?|blockers?|stabili[sz]ers?|potentiators?|correctors?|openers?|suppressors?|binders?|inducers?|PROTACs?|inverse agonists?|partial agonists?|silencers?|disruptors?';
const ROLE_RE = new RegExp('^(?:' + ROLE + ')$', 'i');
const TOK = '[A-Za-z0-9α-ω][A-Za-z0-9α-ω.]*(?:[-/+:×][A-Za-z0-9α-ω.]+)*(?:\\((?:a|[A-Z0-9]{1,3})\\))?';
// words that describe a drug rather than name what it acts on
const STOP = new Set(('a an the this that these those its their our novel new potent selective highly oral orally bioavailable available small molecule small-molecule investigational experimental reversible irreversible covalent non-covalent noncovalent ' +
  'allosteric competitive atp-competitive next-generation second-generation third-generation fourth-generation first-in-class best-in-class brain-penetrant cns-penetrant penetrant long-acting short-acting ultra-long-acting humanized humanised human fully recombinant ' +
  'monoclonal bispecific bi-specific biparatopic trispecific dual triple specific targeted synthetic peripheral peripherally restricted acting central centrally topical inhaled intravenous subcutaneous injectable once-daily once-weekly daily weekly monthly ' +
  'and or of with for as is was be been being in to by on at from other another any known called named potential proprietary differentiated unique innovative engineered modified optimized optimised igg1 igg2 igg4 igg fc glycoengineered afucosylated ' +
  'type class wild-type isoform-selective subtype-selective tumor-selective liver-targeted galnac-conjugated conjugated which who it also both either each such same different various several multiple single first second third only strong moderate weak mild ' +
  'non-steroidal nonsteroidal steroidal broad-spectrum pan mutant mutant-selective mutation-selective direct indirect functional full partial biased balanced unimolecular long short ultra orally-administered low-dose high-dose approved marketed standard ' +
  'concomitant concurrent prior previous background existing current available combined combination plus versus vs placebo drug agent compound medicine therapy treatment therapeutic product candidate molecule antibody inhibitor antagonist agonist receptor ' +
  'next generation generation acid-competitive potassium-competitive non-competitive uncompetitive tight-binding slowly-dissociating clinical-stage preclinical clinical cell-penetrating tissue-selective tissue-specific gut-restricted gut-selective ' +
  'injectable implantable sustained-release extended-release immediate-release modified-release fixed-dose deuterated pegylated lipidated glycosylated stapled cyclic linear chimeric bifunctional heterobifunctional trifunctional multifunctional monovalent bivalent tetravalent molecular glue protac t cell cells engaging engager costimulatory co-stimulatory agent agents nanoparticle liposomal conjugate payload linker prodrug pro-drug analog analogue derivative mimetic multi-target multitarget multi-targeted multikinase multi-kinase antisense oligonucleotide oligonucleotides vaccine peptide nanobody ligand radioligand immunotherapy overactivation activation inhibition expression ' +
  'conserved releasing healthy volunteers volunteer participants participant patients patient subjects subject adults adult children without within under over during after before following are were has have had study studies trial trials phase safety efficacy tolerability ' +
  'evaluate evaluating investigate investigating assess assessing compare comparing remission free relapsed refractory advanced metastatic recurrent solid hexavalent trivalent multivalent pathological rigid conformationally enhanced ' +
  'anthracycline taxane platinum nucleoside nucleotide camptothecin transcon soc add-on ' +
  'disease diseases syndrome disorder disorders deficiency infection infections cancer cancers carcinoma tumor tumors tumour tumours asthma diabetes obesity psoriasis nocturnal paroxysmal').split(' '));
const STOP_SUFFIX = /-(?:formulated|based|conjugated|loaded|encapsulated|linked|fused|derived|like|acting|penetrant|selective|specific|restricted|sparing|biased|dependent|independent|competitive|generation|class|daily|weekly|monthly|release|free|label|blind|controlled|human|naive|resistant|refractory|positive|negative|mutant|mutated|mediated|driven|induced|associated|related|expressing|activated|activating|coupled|gated|containing|binding|targeting|targeted|directed|inducible|enhanced|regulated|responsive|sensitive|interacting|engaging|redirecting|redirected|armed|deficient|proficient|amplified|altered|rearranged|releasing|donating)$/i;
// compound words that are part of a protein's name, not a description of the drug: "cyclin-dependent kinase", "hypoxia-inducible factor"
const NAME_COMPOUND = /^(?:cap|cyclin|calmodulin|calcium\/calmodulin|dna|camp|cgmp|amp|mitogen|rho|receptor|signal|death|p21|hypoxia|wnt|stress|voltage|ligand|nucleotide|apoptosis|interferon|glucose|insulin|ubiquitin|sterol|proliferator|ras|atp|gtp|nad|heme|iron|zinc|oxygen|acid|proton|sodium|potassium|chloride|calcium|leucine|proline|glycogen|myosin|actin|integrin|cell|g-protein|fms|src|ste20|nima|polo|aurora)-(?:dependent|activated|associated|interacting|regulated|inducible|inducing|gated|coupled|sensing|sensitive|binding|like|related|rich|linked)$/i;
const isStop = (w) => !NAME_COMPOUND.test(w) && (STOP.has(w.toLowerCase().replace(/,$/, '')) || STOP_SUFFIX.test(w) || /^non-/i.test(w) || /^(?:multi|muti|poly|broad)-/i.test(w) || /specificity$/i.test(w) || /[a-z]{4,}(?:uria|itis|opathy|penia)$/i.test(w));
// captured "targets" that are a family or a general idea, not a target
const VAGUE = new Set(('kinase tyrosine tyrosinekinase multikinase multi-kinase protease proteasome checkpoint immunecheckpoint immune enzyme receptor protein pump protonpump channel cell cells tumor tumour cancer pathway signal signaling growthfactor hormone cytokine ' +
  'chemokine gene rna dna mrna drug study point pointcheckpoint transporter ion ionchannel calciumchannel sodiumchannel potassiumchannel t-cell tcell bcell b-cell nk nkcell complement coagulation platelet angiogenesis apoptosis cellcycle mitosis dnarepair ' +
  'dnadamageresponse metabolism inflammation fibrosis antigen tumorantigen tumourantigen target targets disease virus viral bacterial bacteria fungal host surface membrane nuclear nuclearreceptor hormonereceptor gpcr gproteincoupledreceptor ' +
  'tki smallmolecule polymerase reversetranscriptase integrase capsid neuraminidase topoisomerase tubulin microtubule immunoproteasome bromodomain epigenetic transcription transcriptionfactor translation splicing synthesis uptake reuptake release secretion ' +
  'absorption production expression activity function growth survival proliferation response stimulating stimulator costimulatory co-stimulatory innate adaptive myeloid lymphoid peptidase helicase ligase synthase phosphatase esterase lipase oxidase reductase transferase hydrolase isomerase nuclease transcriptase receptortyrosinekinase proteinkinase serinethreoninekinase serineprotease cysteineprotease metalloproteinase matrixmetalloproteinase attachment entry fusion maturation assembly replication biofilm efflux cellwall ' +
  'proteinsynthesis dnasynthesis rnasynthesis cellwallsynthesis classicalcomplement alternativecomplement complementpathway mrnasplicing lysineacetyltransferase histoneacetyltransferase histonemethyltransferase histonedemethylase ' +
  'lysinedemethylase argininemethyltransferase proteinargininemethyltransferase deubiquitinase e3ligase e3ubiquitinligase ubiquitinligase solutecarrier gprotein tyrosinephosphatase proteintyrosinephosphatase').split(' '));
// transporters and enzymes named in drug-interaction studies describe the other drug, not the one under test
const DDI = /^(?:CYP(?:1A2|2B6|2C8|2C9|2C19|2D6|2E1|3A4?|3A5|3A4\/5|450)\w*|P-?gp|BCRP|OATP\w*|UGT\w*|MATE\w*|OCT\d|OAT\d|P-glycoprotein|cytochrome)$/i;
const NOT_ANTI = /^(?:tumou?r|cancer|inflammat\w*|drug|viral|virus|bacterial|fungal|angiogen\w*|platelet|coagul\w*|diabet\w*|fibrot\w*|neoplas\w*|body|bodies|emetic|oxidant|prolifer\w*|thrombo\w*|psychotic|depress\w*|epilep\w*|seizure|hypertens\w*|retrovir\w*|malarial?|microbial|infective|obesity|aging|ageing|leukemi\w*|myeloma|lymphoma|sense|gen|genic|cholinergic|histamine|androgen|estrogen|oestrogen|arrhythmi\w*|convuls\w*|anxiety|nausea|pyretic|tussive|spasm\w*|resorptive|hyperglyc\w*|hyperlipid\w*|migraine|vegf therapy|pd-\(l\)1)$/i;
const GENERIC_TAIL = /^(?:receptors?|proteins?|pathway|signaling|signalling|domains?|epitopes?|regions?|sites?|pockets?|fragments?|potassium|sodium|calcium|chloride|ion|genes?|enzymes?|channels?|subunits?|mutations?|mutants?|isoforms?|ligands?|antigens?|complex|axis|interaction|activity|function|expression|levels?|mrna|alleles?|variants?|positive|expressing|specific|selective|directed|targeted|targeting|dependent|driven|mediated|based)$/i;
const BEFORE_OTHER = /\b(?:combination with|combined with|plus|together with|in addition to|added to|co-?administered with|prior|previous(?:ly)?|received|treated with|treatment with|refractory to|resistant to|after|following|failed|failure of|progress(?:ed|ion) on|naive to|naïve to|exposed to|experienced|versus|vs\.?|compared (?:to|with)|comparator|background|concomitant|standard|approved|marketed|such as|including|e\.g\.,?|like|strong|moderate|weak|sensitive|substrate)\s+(?:an?\s+|the\s+|any\s+)?(?:[A-Za-z0-9()/-]+\s+){0,2}$/i;

// things that are written like a symbol but are a kind of medicine, a study term or a disease
const NOT_TARGET = /^(?:SOC|SoC|VHH|ImmTAC|BiTE|DART|TransCon|Fab|scFv|ADCC|CDC|Tregs?|PBMCs?|TCE|NKT?|DCs?|GalNAc|PEG|HSA|TILs?|IgG\d?[a-zκλ]|BSC|RTKs?|GPCRs?|CPIs?|IO|VIVO|VITRO|CAR-?T?|CAR-?NK|TCR-?T?|ADC|mAbs?|bsAb|siRNA|mRNA|DNA|RNA|ASO|AAV\w*|LNP|IgG\d?|IgM|IgA|IgE|Fc|TKIs?|ICIs?|IV|SC|IM|PO|PK|PD|PK\/PD|DDI|QD|BID|TID|RP2D|MTD|DLT|AEs?|SAEs?|ORR|PFS|OS|CR|DOR|US|USA|EU|FDA|NMPA|EMA|CDE|GMP|GCP|I{1,3}|IV|Ia|Ib|IIa|IIb|COVID-?19|SARS-?CoV-?2|HIV(?:-1)?|HBV|HCV|HDV|RSV|HPV\d*|EBV|CMV|HSV|VZV|TB|NSCLC|SCLC|HCC|CRC|AML|ALL|CLL|MM|RRMM|DLBCL|NHL|MDS|TNBC|mCRPC|CRPC|RCC|GBM|PDAC|ESCC|HNSCC|GIST|SLE|RA|MS|IBD|UC|AD|ALS|T2DM|T1DM|NASH|MASH|MASLD|CKD|COPD|IPF|HAE|PNH|ITP|MG|gMG|CIDP|DMD|SMA|HD|NMOSD|AMD|nAMD|DME|GA|HS|PsA|AS|EoE|CSU|CRSwNP|R\/R|1L|2L|3L|ECOG|RECIST|CTCAE|NCI|WHO|ICH|ULN|eGFR|HbA1c|BMI|LDL-?C|HDL-?C)$/;
const WORD_OK = /(?:in|ase|one|oid|ogen|lon|kine|ergic|inic|amine|osine|amate|ycine|notch|wnt|hedgehog|tau|complement|sigma|opioid)$/;
const WORD_NO = new Set(('within protein proteins main certain pain brain skin begin margin origin contain remain obtain maintain explain again vein chain domain strain toxin heparin aspirin warfarin phase disease increase decrease release base case database purchase ' +
  'bone alone done none hormone zone medicine vaccine routine baseline saline combine determine examine define decline online line everyone someone anyone milestone backbone antigen pathogen oxygen hydrogen nitrogen regimen ' +
  'specific systemic chronic clinic public topic toxic basic generic genetic metabolic hepatic therapeutic dynamic diagnostic plain gain train drain grain rain spin thin twin cabin basin coin join login resin satin urine fine mine nine wine marine ' +
  'everything nothing something').split(' '));

function looksLikeTarget(tokens) {
  if (!tokens.length || tokens.length > 4) return false;
  const joined = tokens.join(' ');
  if (joined.length < 2 || joined.length > 48) return false;
  if (tokens.some((t) => DDI.test(t))) return false;
  if (VAGUE.has(keyOf(joined)) || (tokens.length === 1 && VAGUE.has(tokens[0].toLowerCase()))) return false;
  if (/^\d+(?:\.\d+)?$/.test(tokens[0])) return false;
  if (tokens.some((t) => NOT_TARGET.test(t))) return false;
  if (tokens.length === 1 && /^[A-Z]\d{2,4}[A-Z*]$/.test(tokens[0])) return false;                                  // a mutation with no gene: "G12V"
  if (/^(?:kinase|tyrosine|serine|threonine)$/i.test(tokens[0]) && !STRICT.test(tokens[tokens.length - 1]) && tokens.length <= 2) return false;   // the tail of a longer name
  // a symbol (capital letters or a digit inside) is taken as a target; plain words only when they end the way protein and messenger names do
  const symbol = tokens.some((t) => STRICT.test(t));
  if (symbol) return tokens.every((t) => /[A-Z0-9α-ω]/.test(t) || WORD_OK.test(t.toLowerCase()) || /^(?:factor|receptor|alpha|beta|gamma|delta|kinase|synthase|ligase|protein|complement|tyrosine|type|subunit|ligand)$/i.test(t));
  const last = tokens[tokens.length - 1].toLowerCase();
  return tokens.every((t) => /^[A-Za-z][a-z-]{2,}$/.test(t) || /^[A-Z0-9]{1,2}$/.test(t)) && WORD_OK.test(/^[a-z0-9]{1,2}$/i.test(last) && tokens.length > 1 ? tokens[tokens.length - 2].toLowerCase() : last) && !tokens.some((t) => WORD_NO.has(t.toLowerCase()));
}

const FAMILY_TAIL = /^(?:factor|kinase|tyrosine|serine|threonine|chemokine|cytokine|lipid|histone|nuclear|hormone|oncogene|proto-oncogene|helicase|pseudokinase|bromodomain|protease|phosphatase|synthase|hydrolase|oxidase|deacetylase|deubiquitinase|methyltransferase|acetyltransferase|demethylase|transporter|peptidase|lipase|nuclease|polymerase|integrase|ATPase|GTPase|isomerase|dehydrogenase|reductase|transferase|esterase)$/i;
const FAMILY_HEAD = /^(?:receptor|tyrosine|serine|threonine|kinase|protein|enzyme|oncogene|oncoprotein|antigen|gene|cytokine|chemokine|ligand)$/i;
function trimTarget(raw) {
  let t = clean(raw).replace(/^[("'\[]+|[)"'\],.;:]+$/g, '').split(/\s+/).filter(Boolean);
  while (t.length && (isStop(t[t.length - 1]) || GENERIC_TAIL.test(t[t.length - 1]) || ROLE_RE.test(t[t.length - 1]))) t.pop();
  let start = t.length;
  while (start > 0 && !isStop(t[start - 1]) && !/[,;:()]$/.test(t[start - 1]) && !ROLE_RE.test(t[start - 1])) start--;
  const before = start > 0 ? t[start - 1] : '';
  t = t.slice(start).map((x) => x.replace(/^[("'\[]+|[)"'\],.;:]+$/g, '').replace(/(^|[\/:×+])anti-(?:human-)?/gi, '$1').replace(/^Fc-(?=[A-Z])/, '')
    .replace(/-(?:CAR-?T?\d*|ADC|TCR-?T?|mAb|positive|expressing|target\w*|directed|specific|binding|redirected|mutant|mutated|driven)$/i, ''))
    .map((x) => ((x.match(/\(/g) || []).length > (x.match(/\)/g) || []).length ? x + ')' : x)).filter(Boolean);
  while (t.length && /^(?:the|human|a|an)$/i.test(t[0])) t.shift();
  // "FGFR 1/2/3 tyrosine kinase", "WRN helicase", "TYK2 pseudokinase domain": a family word after a symbol adds nothing
  const symbolAt = (i) => i >= 0 && ((STRICT.test(t[i]) && (t[i].length <= 12 || /[A-Z]{2,}/.test(t[i]))) || (/^\d[a-z]?(?:[\/,]\d[a-z]?)*$/.test(t[i]) && i > 0 && STRICT.test(t[i - 1])));
  for (;;) {
    const n = t.length;
    if (n < 2) break;
    if (GENERIC_TAIL.test(t[n - 1])) { t.pop(); continue; }
    if (/^kinase$/i.test(t[n - 1]) && n >= 3 && /^(?:tyrosine|serine|threonine|serine\/threonine)$/i.test(t[n - 2]) && symbolAt(n - 3)) { t.pop(); t.pop(); continue; }
    if (FAMILY_TAIL.test(t[n - 1]) && symbolAt(n - 2)) { t.pop(); continue; }
    break;
  }
  while (t.length > 1 && FAMILY_HEAD.test(t[0]) && STRICT.test(t[t.length - 1])) t.shift();                           // "tyrosine kinase AXL"
  t.before = before;
  return t;
}

/** The shortest run of words at the end of a phrase that a bracketed symbol could stand for ("monoacylglycerol lipase" for MAGL), or null. */
function abbreviated(symbol, words) {
  const want = keyOf(symbol);
  for (let i = words.length - 1; i >= 0; i--) {
    const run = words.slice(i), letters = keyOf(run.join(' '));
    if (letters[0] !== want[0] || letters.length < want.length + 3) continue;
    let at = 0;
    for (const ch of letters) if (ch === want[at]) at++;
    if (at === want.length) return run;
  }
  return null;
}
/** The same first letter, and every letter and digit of the symbol found somewhere in the words: "transmembrane serine protease 6" for TMPRSS6. */
function sameLetters(symbol, words) {
  const want = keyOf(symbol), have = keyOf(words.join(' ')).split('');
  if (have[0] !== want[0] || have.length < want.length + 3) return false;
  for (const ch of want) { const i = have.indexOf(ch); if (i < 0) return false; have.splice(i, 1); }
  return true;
}
// how the name of a protein, as against a disease or a study term, tends to end
const PROTEIN_WORD = /(?:receptors?|kinases?|proteins?|factors?|antigens?|ligands?|transporters?|channels?|hormones?|peptides?|homolog|regulators?|oncogenes?|subunits?|ases?|ins?|ine|ogen|kine|oid|icans?)$/i;
const SUFFIX_WORD = /^(?:\d+[a-z]?|[ivx]+|[a-z]|alpha|beta|gamma|delta|epsilon|zeta|theta|kappa|[α-ω])$/i;
/** Spelled-out names given with their symbol in brackets, as records often write them: [["monoacylglycerol lipase", "MAGL"], ...]. */
export function namedSymbols(text) {
  const s = clean(text), out = [];
  const re = /((?:[A-Za-z0-9α-ω'\/-]+ ){1,7})\(([A-Za-z][A-Za-z0-9α-ω-]{1,11})\)/g;
  let m;
  while ((m = re.exec(s))) {
    if (!STRICT.test(m[2]) || NOT_TARGET.test(m[2])) continue;
    const run = abbreviated(m[2], m[1].trim().split(' '));
    const named = run ? [...run].reverse().find((w) => !SUFFIX_WORD.test(w)) || '' : '';                             // the last word that is not a number or a Greek letter
    if (run && PROTEIN_WORD.test(named.replace(/-\d+$/, '')) && !WORD_NO.has(named.toLowerCase()) && run.some((w) => /^[a-z-]{4,}$/i.test(w) && !/^[A-Z0-9-]+$/.test(w)) && !run.some((w) => isStop(w) && !/^(?:receptor|protein|cell|t|human)$/i.test(w))) out.push([run.join(' '), m[2]]);
    re.lastIndex = m.index + m[0].length - 1;
  }
  return out;
}

const ACTION = (role) => (/inhib|antag|block|suppress|inverse|disrupt/i.test(role) ? 'block' : /agon|activ|potent|open|induc|correct|stabil/i.test(role) ? 'activate' : /degrad|PROTAC|silenc/i.test(role) ? 'remove' : /modul/i.test(role) ? 'modulate' : 'bind');

const KEYWORDS = new RegExp('\\b(' + ROLE + '|targeting|targeted|targets|target|directed|specific|selective|binding|binds|blocks|inhibits|inhibiting|activates|activating|degrades|degrading|silences|silencing|against|antibody|antibodies|bispecific|monoclonal|humanized|human|the|both|anti|receptors?|kinase|protein|enzyme|channel|of|for|to|toward|and)\\b', 'gi');
const PATTERNS = [
  // "X inhibitor", "X receptor agonist"
  { re: new RegExp('((?:' + TOK + '[ ,]+){0,3}' + TOK + ') (?:(receptors?|kinase|protein|enzyme|channel) )?(' + ROLE + ')(?![A-Za-z-])', 'g'), pick: (m) => ({ raw: m[1] + (m[2] && /^kinase$/i.test(m[2]) && /(?:tyrosine|serine|threonine)$/i.test(m[1]) ? ' kinase' : ''), role: m[3] }) },
  // "... (X) inhibitor": the symbol given in brackets after a long name
  { re: new RegExp('\\((' + TOK + ')\\)\\s+(?:[A-Za-z-]+\\s){0,2}?(' + ROLE + ')(?![A-Za-z-])', 'g'), pick: (m) => ({ raw: m[1], role: m[2], symbolOnly: true }) },
  // "inhibitor of X", "agonist of the X receptor"
  { re: new RegExp('(' + ROLE + ') (?:of|for|to|against|targeting) (?:the |human |both )?((?:' + TOK + ' ){0,3}' + TOK + ')', 'g'), pick: (m) => ({ raw: m[2], role: m[1], after: true }) },
  // "anti-X antibody", "anti-X/Y"
  { re: new RegExp('\\banti[- ]?(?:human[- ])?(' + TOK + '(?: \\d{1,2}(?:\\.\\d)?(?![A-Za-z0-9]))?)', 'g'), pick: (m) => ({ raw: m[1], role: 'anti', anti: true }) },
  // "X-targeting", "X-directed", "X-binding"
  { re: new RegExp('(' + TOK + ')-(?:targeting|targeted|directed|binding)\\b', 'g'), pick: (m) => ({ raw: m[1], role: 'targeting' }) },
  // "X targeting CAR", "X-specific antibody"
  { re: new RegExp('(' + TOK + ')[- ](?:targeting|targeted|directed|specific) (?:CAR|chimeric|antibody|ADC|T[- ]cell|TCR|radioligand|radiopharmaceutical|siRNA|antisense|oligonucleotide|bispecific|therapy|agent|small|monoclonal|humanized|fully|vaccine|peptide|nanobody|ligand|degrader|NK|conjugate|immunotherapy|fusion)', 'gi'), pick: (m) => ({ raw: m[1], role: 'targeting' }) },
  // "targeting X", "directed against X", "binds to X", "silences X", "antibody against X"
  { re: new RegExp('\\b(targeting|targets|target|directed (?:against|at|to|toward)|specific (?:for|to)|binds(?: to)?|binding to|blocks|inhibits|inhibiting|activates|degrades|degrading|silences|silencing|knocks? down|antibody (?:of|to|for|against)) (?:the |human |both )?((?:' + TOK + ' ){0,2}' + TOK + ')', 'g'), pick: (m) => ({ raw: m[2], role: /inhib|block/.test(m[1]) ? 'inhibitor' : /activ/.test(m[1]) ? 'activator' : /degrad|silenc|knock/.test(m[1]) ? 'degrader' : 'targeting', after: true, verb: true }) },
  // "X CAR-T", "X siRNA", "X ADC", "X bispecific"
  { re: new RegExp('(' + TOK + '(?: [A-Z]\\d{2,4}[A-Z])?) (?:CAR[- ]?T|CAR[- ]?NK|TCR[- ]?T|siRNA|ASO|ADC|mAb|monoclonal antibody|antibody|bispecific|radioligand|degrader|PROTAC)\\b', 'g'), pick: (m) => ({ raw: m[1], role: 'targeting', symbolOnly: true, loose: true }) },
];
const CUT = /^(?:in|for|with|and|or|that|which|being|as|to|is|was|has|when|administered|given|developed|under|designed|intended|used|currently|patients|participants|subjects|adults|healthy|on|at|by|from|via|through|while|but|are|were|will|may|can|could|plus|versus|vs|who|whose|after|before|during)$/i;

/** Every target phrase one piece of text states, with the words around it. */
export function targetsIn(text, opts) {
  let s = clean(text);
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length > 24 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.6) return [];        // a title typed in capitals: every word would look like a symbol
  s = s.replace(/\bpoly[- ]?\(?ADP[- ]ribose\)?[- ]polymerase[- ]?(?=\d)/gi, 'PARP').replace(/\bpoly[- ]?\(?ADP[- ]ribose\)?[- ]polymerase\b/gi, 'PARP');
  s = s.replace(KEYWORDS, (m) => m.toLowerCase());
  s = s.replace(new RegExp('-(?=(?:' + ROLE + ')\\b)', 'g'), ' ');                                              // "HDAC-inhibitor"
  s = s.replace(new RegExp('[- ](?:selective|specific)(?= (?:' + ROLE + ')\\b)', 'g'), '');                      // "KRAS G12C-selective inhibitor"
  s = s.replace(new RegExp('\\s\\((?:[^()]*\\s[^()]*)\\)(?=\\s(?:[a-z-]+\\s){0,2}(?:' + ROLE + ')\\b)', 'g'), ''); // "KRAS G12C (ON and OFF) inhibitor"
  s = s.replace(new RegExp('(' + TOK + ') \\((' + TOK + ')\\)(?= (?:[a-z-]+ ){0,2}(?:' + ROLE + ')\\b)', 'g'), (m, a) => (STRICT.test(a) ? a : m));
  const found = [];
  for (const p of PATTERNS) {
    p.re.lastIndex = 0;
    let m;
    while ((m = p.re.exec(s))) {
      const got = p.pick(m);
      if (got.anti && opts && opts.noAnti) continue;
      let tokens;
      if (got.anti) {
        if (NOT_ANTI.test(got.raw) || !/^[A-Z0-9α-ω]/.test(got.raw)) continue;
        tokens = trimTarget(got.raw.replace(/[.,;:]+$/, ''));
      } else if (got.after) {
        const words = clean(got.raw).split(/\s+/);
        const cut = words.findIndex((w) => CUT.test(w) || /[,;:.]$/.test(w));
        tokens = trimTarget((cut < 0 ? words : words.slice(0, cut + (/[,;:.]$/.test(words[cut] || '') ? 1 : 0))).join(' '));
        // "an agonist of the receptor tyrosine kinase B (TrkB)": take the symbol the record itself gives for the name just read
        const more = cut < 0 ? s.slice(m.index + m[0].length).match(/^((?:\s+[A-Za-z0-9α-ω-]+){0,3})\s*\(([A-Za-z][A-Za-z0-9α-ω-]{1,11})\)/) : null;
        const named = more ? [...words, ...more[1].trim().split(/\s+/).filter(Boolean)] : [];
        if (more && STRICT.test(more[2]) && !NOT_TARGET.test(more[2]) && (abbreviated(more[2], named) || (tokens.length && sameLetters(more[2], named.slice(named.indexOf(tokens[0]) >= 0 ? named.indexOf(tokens[0]) : 0))))) { const before = tokens.before; tokens = [more[2]]; tokens.before = before; }
      } else tokens = trimTarget(got.raw);
      if (tokens.length === 1 && /^(?:compound|agent|drug|product|candidate|medicine|formulation)s?$/i.test(tokens.before || '')) continue;       // "Compound FS2": a name, not a target
      if (/^inhibitors$/i.test(got.role) && /^(?:factor ?(?:viii|ix|8|9)|fviii|fix)$/i.test(tokens.join(' '))) continue;                                  // haemophilia "with inhibitors"

      if (got.symbolOnly && !((tokens.length === 1 || (tokens.length === 2 && /^[A-Z]\d{2,4}[A-Z]$/.test(tokens[1]))) && /[A-Z]{2,}|[A-Za-z]+-?\d/.test(tokens[0]))) continue;
      if (got.verb && /\b(?:enzymes?|receptors?|kinases?|cytokines?|chemokines?|hormones?|genes?|pathways?|channels?|transporters?) (?:that|which) (?:[a-z]+ )?$/i.test(s.slice(Math.max(0, m.index - 60), m.index))) continue;
      if (got.verb && /\b(?:mutations?|alterations?|variants?|fusions?|rearrangements?|amplifications?|deletions?|overexpression|aberrations?|tumou?rs?|cancers?|cells?|patients)\b/i.test(got.raw)) continue;
      if (!looksLikeTarget(tokens)) continue;
      const at = m.index + Math.max(0, m[0].indexOf(tokens[0]));
      if (BEFORE_OTHER.test(s.slice(Math.max(0, at - 70), at))) continue;
      found.push({ target: tokens.join(' '), action: got.anti || got.role === 'targeting' ? 'bind' : ACTION(got.role), index: m.index, end: m.index + m[0].length, at, text: s, loose: !!got.loose });
    }
  }
  return found;
}

export const FIH = /\bfirst[- ]in[- ]humans?\b|\bfirst[- ]time[- ]in[- ]humans?\b|\bFIH\b|\bFTIH\b/i;
export const CLAIM = /\bfirst[- ]in[- ]class\b/i;

export function aliasRe(alias) {
  const body = esc(clean(alias)).replace(/[- ]+/g, '[- ]?');
  return new RegExp('(?<![A-Za-z0-9])' + body + '(?![A-Za-z0-9])', 'gi');
}

/** Words that mean the mechanism named next belongs to some other medicine: an earlier treatment, a partner or a comparator. */
export const OTHER_DRUG = /\b(?:previous(?:ly)?|prior|pre-?treated|treated with|treatment with|refractory|resistant|resistance|failed|failure|progress(?:ed|ion|ing)|intoleran(?:t|ce)|inadequate|insufficient|exposed|experienced|na[iï]ve|receiving|received|stable|background|standard|approved|marketed|premedication|pre-medication|prophyla\w+|rescue|concomitant|co-?administ\w+|comparator|versus|compared|such as|including|e\.g\.|combination with|combined with|plus|together with|add-on to|added to|on top of|adjunct(?:ive)? to|alongside)\b/i;
export const IMAGING = /\b(?:PET|SPECT|PET\/CT|PET\/MRI?|imaging agent|radiotracer|tracer|diagnostic|contrast agent)\b|\[?68\s?-?Ga\]?|\[?18\s?-?F\]?(?![A-Za-z])|\[?89\s?-?Zr\]?|99m\s?-?Tc|\[?64\s?-?Cu\]?(?=.{0,40}(?:PET|imaging))/;
/** Written like a gene or protein symbol (capitals, or letters with a digit), as against a spelled-out name. */
export const isSymbol = (text) => clean(text).split(/\s+/).some((t) => /[A-Z]{2,}|[A-Za-z]+-?\d|\d-?[A-Za-z]|[α-ω]/.test(t));
/** "CDK2/4/6" -> CDK2, CDK4, CDK6; "PSMAx4-1BB" -> PSMA, 4-1BB; "PD-1-IL-2RA-IL-2" -> its three symbols; "TIGIT/anti-PVRIG" -> TIGIT, PVRIG. */
export function partsOfTarget(text) {
  const t = clean(text).replace(/^pan-/i, '').replace(/(^|[\/:×+])anti-/gi, '$1').replace(/^x(?=[A-Z])/, '').replace(/^([A-Za-z]{2,}) (?=\d[a-z]?(?:[\/,]\d[a-z]?)+$)/, '$1');
  let raw = t.split(/\s*[\/:×+]\s*|(?<=[A-Z0-9])x(?=[A-Z][A-Z0-9]|\d)|(?<=\d[A-Z]{0,2})-(?=[A-Z]{2})/).map((x) => x.trim()).filter(Boolean);
  raw = raw.flatMap((x) => { const bits = x.split('-'); return bits.length > 1 && bits.every((b) => /^[A-Za-zα-ω]{2,}[A-Za-z0-9α-ω]*$/.test(b) && b.length >= 3 && /[A-Z]/.test(b)) ? bits : [x]; });
  if (!raw.length) return [];
  const lead = (raw[0].match(/^[A-Za-zα-ω-]+?(?=-?\d)/) || [''])[0];
  return [...new Set(raw.map((x) => (/^\d+[a-zA-Z]?$/.test(x) && lead ? lead + x : x)))].filter((x) => x.length >= 2);
}
/** The family a named form belongs to: "PI3Kα" -> PI3K, "KRAS G12D" -> KRAS, "IL-2v" -> IL-2. Empty when the name is not a form of something. */
export function baseOf(text) {
  const t = clean(text);
  let m = t.match(/^(.*?[A-Za-z0-9)])[- ]?(?:[α-ω]|alpha|beta|gamma|delta|epsilon|zeta|theta|kappa)$/i);
  if (!m) m = t.match(/^([A-Za-z][A-Za-z0-9-]+) (?:[A-Z]\d{2,4}[A-Z*]?|exon ?\d+.*|ex\d+.*|mutant|wild-type)$/);
  if (!m) m = t.match(/^(.*[α-ω])[A-Z]\d{2,4}[A-Z*]$/);                                                            // "PI3KαH1047R"
  if (!m) m = t.match(/^(KRAS|NRAS|HRAS|BRAF|EGFR|PIK3CA|IDH1|IDH2|JAK2|FLT3|KIT|ESR1|AKT1|TP53|p53)[- ]?[A-Z]\d{2,4}[A-Z*]$/i);
  if (!m) m = t.match(/^(.*\S)\((?:ON|OFF)\)$/i);                                                                   // "KRAS G12C(ON)"
  if (!m) m = t.match(/^(.*\d)v$/);                                                                                 // "IL-2v", a variant
  const base = m ? m[1].trim() : '';
  return base.length >= 3 && isSymbol(base) && keyOf(base) !== keyOf(t) ? base : '';
}
/** Every family above a named form, nearest first: "KRAS G12C(ON)" -> KRAS G12C, KRAS. */
export function familyOf(text) {
  const out = [];
  for (let b = baseOf(text); b && out.length < 3; b = baseOf(b)) out.push(b);
  return out;
}
/** Other ways the same target is written: Greek letters spelled out or dropped to a Latin letter. */
export function variantsOf(text) {
  const t = clean(text), v = new Set([t]);
  if (/[α-ω]/.test(t)) {
    v.add(t.replace(/[α-ω]/g, (c) => ' ' + (GREEK[c] || c)).replace(/\s+/g, ' ').trim());
    v.add(t.replace(/[α-ω]/g, (c) => GREEK[c] || c));
    v.add(t.replace(/[α-ω]/g, (c) => (GREEK[c] || c)[0]));
  }
  const spelled = t.replace(/[- ]?\b(alpha|beta|gamma|delta|epsilon|zeta|theta|kappa)\b/gi, (m, w) => Object.keys(GREEK).find((g) => GREEK[g] === w.toLowerCase()) || m);
  if (spelled !== t) v.add(spelled);
  return [...v].filter((x) => x.length >= 2);
}
