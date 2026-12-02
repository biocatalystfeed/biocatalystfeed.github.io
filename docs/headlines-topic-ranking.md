# Headlines topic tiers and lead rotation

Rescored `data/headlines.json` as generated at `2026-12-02T19:18:15.058Z` (56 items). New ranks are the page order from `selectHeadlines` then `assignLead` with an empty lead state, at that timestamp. Font tiers (`tier`, from significance) are unchanged. `topic_tier` is the new label.

The 14-word headline test still grandfathers `sinclair-er-100` and `viren-jain-brain-not-ram`. Those live titles are not rewritten. The SL-100 title is 20 words and is not in `data/headlines.json` (it is on open PR #61), so it is not added to that list.

## Tiers and keywords

Matching is case-insensitive, uses word boundaries, and allows a trailing plural `s` on phrases that end with a letter. The headline is tried before the blurb. Precedence is tier 1, then tier 4, then tier 2, then tier 3. A tier 2 match is demoted to tier 3 when the text is a narrow regulator approval (`fda`/`ema`/`mhra` approval or authorisation, “Europe recommends”, “Europe backs”, “wins FDA approval”, a complete response letter, or a marketing authorisation). Unmatched text is tier 3. The list is `scripts/headlines/topic_tiers.json`, read by `scripts/headlines/topic-tiers.mjs`. The same file is the contract for the podcast poller and the X picks review; neither scorer lives in this repository.

Weights multiply `rankScore`. They do not change the font tier.

| Tier | Weight | Meaning | Phrases |
| --- | ---: | --- | --- |
| 1 | 2.8 | Longevity, age reversal, lifespan, healthspan, and human optimization through innovation | age reversal, age-reversal, age reset, age-reset, reverse/reversing/reverses/reversed aging, reverse/reversing ageing, anti-aging, anti-ageing, anti aging, anti ageing, defeating/defeat aging, defeating ageing, lifespan extension, extend/extends/extending lifespan, lifespan, life span, healthspan, health span, longevity, geroprotector, geroprotection, geroprotective, senolytic, senomorphic, partial reprogramming, epigenetic reprogramming, cellular reprogramming, rejuvenation, rejuvenate, biological age, epigenetic age, epigenetic clock, aging clock, ageing clock, human optimization, human optimisation, health optimization, health optimisation, yamanaka, ER-100, SL-100, NAD+, NMN, aging, ageing |
| 2 | 1.35 | Prevention of major age-related diseases and broad platform advances | alzheimer, dementia, parkinson, neurodegeneration, neurodegenerative, frailty, sarcopenia, cardiometabolic, cardiovascular, atherosclerosis, atrial fibrillation, cancer prevention, prevent/preventing cancer, geroscience, gene editing, genome editing, base editing, prime editing, therapeutic platform, drug discovery platform, crispr |
| 3 | 1 | Single-disease approvals and development news | gastrointestinal stromal, gist, fda approval, cold and flu, lung cancer, breast cancer, multiple myeloma, gastroesophageal, lyme disease, muscular dystrophy, plus the narrow-approval patterns above, plus anything unmatched |
| 4 | 0.7 | Business, market, and financing | series a/b/c/d, financing, fundraise, fundraising, initial public offering, ipo, market cap, share price, shares rebound, material definitive agreement, officer change, raises $, raised $, private placement, buyout, merger, acquisition, plunges, stock |

## Formula

Significance is unchanged: clamp to 0–100 of the rule base, plus adjustments, plus the day-bucket recency points, plus feedback.

`recencyFactor = max(0.25, 0.5 ** (ageHours / 24))`.

**Before.** `rankScore = significance × recencyFactor × (1 + breakingBoost) × articleBoost`.

Breaking boost (up to 0.35 for the first 2 hours, zero by 12 hours) applied when significance was at least 88 and the item was not passive. `articleBoost` is 1.35 for `bcf-articles` and 1 otherwise. Every date-only or missing publish time counted as 24 hours old, so recency never moved those items again. A regulator could lead whenever significance was at least 88. BioCat explainers could not lead. An incumbent held the lead for 12 hours.

**After.** `rankScore = significance × recencyFactor × topicWeight × (1 + breakingBoost) × articleBoost`.

Breaking boost still requires significance of at least 88 and a non-passive item, and it is withheld when a phrase match lands in topic tier 3 or 4. A timestamp uses its real age. A past or same-day date-only value ages from 00:00 UTC. A future date-only value and a missing time still count as 24 hours. A regulator can lead only when its topic tier is 1 or 2 and its significance is at least 88. A topic tier 1 or 2 BioCat explainer can lead below that floor. Topic tier 1 and 2 items can sit in the top four slots for 7 days; other items still drop out of those slots after 48 hours.

## Why the lead stayed put, and how it rotates

Three things kept one headline in the top slot. Date-only items never aged past 24 hours, so the significance-100 GIST approval stayed at the top of a deterministic sort. The lead lock then held whichever item won for 12 hours, and after the lock expired that same item was often the only one at the significance floor of 88, so the sort put it back. The job only rebuilt the page about every 6 hours.

The lead is now chosen from the top 5 lead-eligible items whose `rankScore` is within 15% of the best. Inside a 2-hour time bucket the current lead stays. The next bucket rotates by `bucket % pool size`. A continuous stint cannot run longer than 6 hours. A newer item about the same event can still replace the lead inside the 24-hour event window. After 24 hours that event cannot lead again.

## Refresh cadence

**Before.** Primary cron `20 1,7,13,19 * * *` (01:20, 07:20, 13:20, 19:20 UTC, every 6 hours). Backup `0 2,8,14,20 * * *`, 40 minutes later. The job skipped when `generated_at` was under 3 hours old, so the backup did not write a second file. The Cloudflare timer used the same primary slots and the same 3-hour gate. Generated data was committed about every 6 hours.

**After.** Primary cron `20 */2 * * *` (every 2 hours at minute 20). Backup `0 1,3,5,7,9,11,13,15,17,19,21,23 * * *`, still 40 minutes later. The job skips when `generated_at` is under 1.75 hours old, so a slightly late cron still runs and the backup cannot commit a second file. The Cloudflare timer uses `20 */2 * * *` and the same 1.75-hour gate. Generated data is not committed more often than every 2 hours.

## Local build

`node scripts/headlines/populate.mjs` exited 0 and wrote 56 items at `2026-12-02T19:34:44Z`. The lead was the ER-100 explainer (topic tier 1). The GIST approval was position 13, topic tier 3. That generated file is not in this branch: the previous edition was committed at 19:18 UTC, inside the 2-hour cadence, and the run also rewrote the homepage dateline. The next scheduled job applies this ranker to a fresh fetch.

## Rank table

Old rank is the position in the current file. New rank is the rescored page position. The GIST approval is old 1, new 13, topic tier 3.

The SL-100 explainer is not in this file. Scored as an approved BioCat explainer dated 2026-12-02 (significance 64, the `bcf-explainer` rule), it is topic tier 1 with `rankScore` 138.5. Inserted into this set it would be position 1. In that combined list the ER-100 explainer would be position 2 and the GIST approval position 14. The table below is the current file only, so ER-100 is the new lead.

| Old | New | Tier | Source | Title |
| ---: | ---: | ---: | --- | --- |
| 1 | 13 | 3 | FDA Drugs@FDA (openFDA) | Cogent's Ekitna (bezuclastinib) wins FDA approval, a KIT inhibitor for adults with advanced GIST |
| 2 | 15 | 3 | European Medicines Agency | Europe recommends AstraZeneca's Baxfendy for high blood pressure in adults |
| 3 | 14 | 3 | BioCat | Google's Viren Jain says the brain is not RAM: what it knows lives in its wiring |
| 4 | 17 | 3 | European Medicines Agency | Europe backs Fortvita Biologics' Zybrivo for a common form of lung cancer in adults |
| 5 | 16 | 3 | BioCat | Why AI models still struggle to read lab gels, plasmid maps and tissue slides |
| 6 | 19 | 3 | European Medicines Agency | Europe recommends SFL Deutschland's Aumseqa for a common form of lung cancer in adults |
| 7 | 1 | 1 | BioCat | Sinclair says age reversal is now being tested in people. Here's what the ER-100 trial involves. |
| 8 | 20 | 3 | FDA complete response letters (openFDA) | FDA sends Capricor, Inc. a complete response letter |
| 9 | 2 | 2 | ClinicalTrials.gov | Phase 3 Milvexian study in atrial fibrillation reaches its primary completion Dec 8 |
| 10 | 22 | 3 | FDA complete response letters (openFDA) | FDA sends Summit Therapeutics Inc. a complete response letter |
| 11 | 5 | 3 | ClinicalTrials.gov | Phase 3 ADA study reaches primary completion Dec 7 |
| 12 | 26 | 3 | FDA Purple Book | Fayuvi (rebisufligene etisparvovec-hopf) gets a Purple Book license |
| 13 | 7 | 3 | ClinicalTrials.gov | Phase 3 ZILRETTA study in glenohumeral osteoarthritis reaches primary completion Dec 4 |
| 14 | 28 | 3 | OpenAI News | GPT-6 models demonstrate intrinsic protein-design capabilities |
| 15 | 9 | 3 | ClinicalTrials.gov | Phase 3 OspA-Based study in lyme disease reaches its primary completion Dec 4 |
| 16 | 4 | 3 | UK MHRA | Are you accidentally doubling up on your cold and flu medicines? |
| 17 | 33 | 3 | FDA Purple Book | Purple Book: Yesafili is interchangeable with Eylea |
| 18 | 30 | 3 | UK MHRA | MHRA approves linvoseltamab to treat adults with multiple myeloma |
| 19 | 34 | 3 | Federal Register | FDA advisory meeting Nov 19: Microbiology Devices Panel |
| 20 | 32 | 3 | UK MHRA | MHRA approves zanidatamab (Ziihera) for the treatment of gastroesophageal cancer |
| 21 | 21 | 3 | Google DeepMind | CellGemma: Predicting cell responses to help accelerate cancer research |
| 22 | 23 | 3 | NVIDIA Blog | Patients Move Closer to Better Treatments as NVIDIA and Healthcare Leaders Speed Research |
| 23 | 36 | 3 | FDA press releases | FDA approves a new treatment for Early-Stage Breast Cancer in More Than 20 |
| 24 | 25 | 3 | Europe PMC | Top ten news stories in 2026 |
| 25 | 38 | 3 | FDA press releases | FDA Approves First Treatment for Limb-Girdle Muscular Dystrophy Type 2I/R9 |
| — | 1 if added | 1 | BioCat | Sinclair says his age-reset pill SL-100 could be tried in people as soon as next year. Nothing is published yet. |
