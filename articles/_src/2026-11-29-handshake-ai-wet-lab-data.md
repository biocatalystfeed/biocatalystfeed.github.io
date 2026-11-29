---
type: explainer
title: "Why AI models still struggle to read lab gels, plasmid maps and tissue slides"
dek: "On a Nov 9 Latent Space episode, Handshake AI's life sciences team walked through its VIALS benchmark and described how the company supplies wet-lab and expert data to AI labs. Here is what they said."
date: 2026-11-29
updated: 2026-11-29
author: "BioCatalyst Feed staff"
tags: [explainer, AI, life sciences, benchmarks, training data, Handshake AI, VIALS]
claim:
  speaker: "Nick Magazine (runs the STEM business at Handshake AI, including life sciences) and other Handshake AI team members"
  show: "Latent Space"
  episode_title: "What Frontier Labs Buy: A Data Deep Dive with Handshake AI — Garrett Lord & Team"
  episode_date: 2026-11-09
  timestamps: ["49:12", "49:57", "55:02", "1:04:54", "1:06:56", "1:07:09", "1:08:27", "1:08:51"]
  url: "https://latent.space/p/handshake/"
  transcript_source: official (Latent Space transcript VTT; speakers not labeled)
  audio_checked: false
evidence_stage: "Unverified"
evidence_note: "The model scores come from Handshake AI's own VIALS benchmark, posted as a preprint that has not been peer reviewed, and the data-supply details are the company's own description on the episode."
status: approved
quote_verification: official_transcript_accepted_by_publisher
quote_verification_date: 2026-11-29
corrections: []
sources:
  - id: 1
    title: "What Frontier Labs Buy: A Data Deep Dive with Handshake AI — Garrett Lord & Team"
    publisher: "Latent Space"
    url: "https://latent.space/p/handshake/"
    type: transcript
    fetched_at: 2026-11-29
  - id: 2
    title: "Episode transcript (VTT)"
    publisher: "Latent Space"
    url: "https://rss.beehiiv.com/podcasts/transcriptions/01a1c104-0c36-7bb0-9cd9-d552c4d789a7.vtt"
    type: transcript
    fetched_at: 2026-11-29
  - id: 3
    title: "ATLAS Visual Life Sciences (VIALS) Benchmark"
    publisher: "Handshake"
    url: "https://joinhandshake.com/research/benchmarks/vials/"
    type: company-statement
    fetched_at: 2026-11-29
  - id: 4
    title: "VIALS: A Benchmark for Visual Interpretation of Artifacts in the Life Sciences"
    publisher: "arXiv"
    url: "https://arxiv.org/abs/2608.21357"
    type: paper
    fetched_at: 2026-11-29
  - id: 5
    title: "Handshake AI Program"
    publisher: "Handshake"
    url: "https://joinhandshake.com/ai/"
    type: company-statement
    fetched_at: 2026-11-29
---

## The claim

On the Nov 9, 2026 episode of *Latent Space*, "What Frontier Labs Buy: A Data Deep Dive with Handshake AI," two members of Handshake AI's life sciences team, Nick Magazine and Jonas Mueller, showed examples from VIALS, the company's benchmark of lab images [1][2]. Their main point was that today's AI models often misread the everyday images scientists work with, such as protein gels, plasmid maps and tissue slides [2]. Handshake AI is the AI training-data business of Handshake, the career network [1][3].

Walking through a gel example, Magazine said these tasks "look very noisy and very complicated, but when you fundamentally understand just what the question is asking, they simplify quite quickly." (49:12) [2] The team said that even the top models score around 50% or lower on the benchmark [2].

## Why it's interesting

Lab work produces a lot of pictures. Scientists read gels to see which proteins are present, read plasmid maps (circular diagrams of a ring of DNA used to make proteins in the lab) to plan experiments, and read stained tissue slides to judge damage [2]. VIALS collects 161 of these interpretation tasks, drawn from the kinds of images used in biotech work rather than polished figures from papers and textbooks [3][4].

The team said the tasks are not especially advanced. They described the topics as upper-undergraduate to graduate level and said the experts who help build the tasks typically take under a minute per task [2]. The benchmark's authors write that frontier vision-language models "are unable to accurately interpret these scientific images," while scientists with the right expertise find them straightforward [4]. On the benchmark's public leaderboard, the highest-scoring of 14 models listed is just under 50% accurate [3]. The paper is a preprint and has not been peer reviewed [4].

## What the models get wrong

In the gel example, an expert counts a faint band as real, and the correct answer follows from that. The model on screen treated the faint band as absent and gave a different answer [2]. Magazine described the problem as a mix of human judgment, knowing where to look, and visual noise, which he called "a human taste element" (49:57) [2]. In a brain-tumor tissue task, the question asked which two of nine slides showed the most advanced disease state. The team said an expert would pick two slides, while the model picked those two plus a third [1][2].

For the plasmid map, the team said one problem sits in how a model turns a picture into something it can reason about. When the team had models first write a description of the image and then answer from that description alone, the descriptions often left out the most important details, for example describing the map as a series of rings without the proportions of each segment [2]. Giving models Python tools for image analysis helped, the team said, but accuracy was still under 60% [2]. They also said models tend to report high confidence even when their answer is wrong [2].

Why don't models learn this from the scientific literature? Magazine said published papers show only a few representative images out of the hundreds or thousands of experiments behind them, so the training data models see is narrow [2]. He said the know-how for reading these images is something "passed down almost by oral tradition by scientists." (55:02) [2] A Handshake AI team member added that synthetic data made by models was rarely useful for this, because it was "almost never realistic and hard" (1:04:54) [2].

## How Handshake AI says it supplies the data

Asked how a biology-focused AI lab would get data from Handshake AI, a team member described two routes [2]. The first is wet-lab work: "we're able to procure, create, um, work with partners to get wet lab work" (1:06:56), which the team said is usually custom and arranged case by case. The short version, in the team member's words: "if you want it, we can build it." (1:07:09) [2]

The second route is ready-made material created by experts in Handshake's network: image artifacts, professional artifacts and text prompts built at large scale to train a specific skill, such as one step of drug discovery or medical imaging work [2]. The benchmark tasks themselves, the team said, are made with experts from the pharmaceutical industry [2].

On why a lab would not simply hire a contract research organization (CRO), the team member pointed to volume, trust and expertise. "We work in thousands, if not tens of thousands typically," they said (1:08:27), adding that labs' needs change weekly or even daily [2]. Their answer was the company's structure: "the way that Handshake is built is from the ground up. It's an expert network." (1:08:51) [2] Handshake's AI program page describes a community of more than 750,000 students, professionals and experts, including people with PhDs in fields such as chemistry, medicine and cell and molecular biology [5].

## What to watch

The episode spent about 40 minutes on life sciences, but only a few minutes on how the wet-lab data is actually produced. It did not name partners, describe specific wet-lab datasets, or give figures for the custom work [1][2]. The VIALS dataset and code are public, so outside researchers can test models on it themselves [3][4]. Independent results on the benchmark, and any peer-reviewed version of the paper, would show how well these findings hold up [3][4].
